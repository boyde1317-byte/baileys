import { proto } from '../../WAProto/index.js';

const asBytes = value => {
    if (value instanceof Uint8Array)
        return value;
    if (value instanceof ArrayBuffer)
        return new Uint8Array(value);
    if (ArrayBuffer.isView(value))
        return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    if (typeof value === 'string')
        return new TextEncoder().encode(value);
    throw new TypeError('Expected Uint8Array, ArrayBuffer, ArrayBufferView, or string');
};

const concat = chunks => {
    const size = chunks.reduce((total, chunk) => total + chunk.length, 0);
    const output = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
        output.set(chunk, offset);
        offset += chunk.length;
    }
    return output;
};

export const encodeVarint = value => {
    let number = typeof value === 'bigint' ? value : BigInt(value);
    if (number < 0n)
        throw new RangeError('Varints must be unsigned');
    const bytes = [];
    do {
        let byte = Number(number & 0x7fn);
        number >>= 7n;
        if (number)
            byte |= 0x80;
        bytes.push(byte);
    } while (number);
    return Uint8Array.from(bytes);
};

const readVarint = (bytes, offset) => {
    let value = 0n;
    let shift = 0n;
    let cursor = offset;
    while (cursor < bytes.length) {
        const byte = bytes[cursor++];
        value |= BigInt(byte & 0x7f) << shift;
        if (!(byte & 0x80))
            return { value, nextOffset: cursor };
        shift += 7n;
        if (shift > 70n)
            throw new Error('Malformed protobuf varint');
    }
    throw new Error('Truncated protobuf varint');
};

const toSafeNumber = value => value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : value;

const normalizeFieldValue = (wireType, value) => {
    if (wireType === 0)
        return encodeVarint(value);
    if (wireType === 1) {
        const number = BigInt(value);
        const output = new Uint8Array(8);
        new DataView(output.buffer).setBigUint64(0, number, true);
        return output;
    }
    if (wireType === 2)
        return concat([encodeVarint(asBytes(value).length), asBytes(value)]);
    if (wireType === 5) {
        const output = new Uint8Array(4);
        new DataView(output.buffer).setUint32(0, Number(value), true);
        return output;
    }
    throw new RangeError(`Unsupported protobuf wire type: ${wireType}`);
};

/** Encode raw protobuf fields without requiring a generated .proto file. */
export const encodeProtoFields = fields => {
    const entries = Array.isArray(fields)
        ? fields
        : Object.entries(fields).map(([fieldNumber, value]) => ({ fieldNumber: Number(fieldNumber), value }));
    return concat(entries.map(field => {
        const fieldNumber = Number(field.fieldNumber ?? field.number);
        const value = field.value;
        const wireType = field.wireType ?? (typeof value === 'number' || typeof value === 'bigint' ? 0 : 2);
        if (!Number.isInteger(fieldNumber) || fieldNumber < 1 || fieldNumber > 0x1fffffff)
            throw new RangeError(`Invalid protobuf field number: ${fieldNumber}`);
        return concat([encodeVarint((BigInt(fieldNumber) << 3n) | BigInt(wireType)), normalizeFieldValue(wireType, value)]);
    }));
};

/** Decode raw protobuf fields while preserving their exact encoded bytes. */
export const decodeProtoFields = input => {
    const bytes = asBytes(input);
    const fields = [];
    let offset = 0;
    while (offset < bytes.length) {
        const start = offset;
        const tag = readVarint(bytes, offset);
        offset = tag.nextOffset;
        const fieldNumber = Number(tag.value >> 3n);
        const wireType = Number(tag.value & 7n);
        let value;
        let rawValue;
        if (wireType === 0) {
            const valueStart = offset;
            const result = readVarint(bytes, offset);
            offset = result.nextOffset;
            value = toSafeNumber(result.value);
            rawValue = bytes.slice(valueStart, result.nextOffset);
        }
        else if (wireType === 1) {
            if (offset + 8 > bytes.length)
                throw new Error('Truncated fixed64 protobuf field');
            rawValue = bytes.slice(offset, offset + 8);
            value = new DataView(rawValue.buffer, rawValue.byteOffset).getBigUint64(0, true);
            offset += 8;
        }
        else if (wireType === 2) {
            const length = readVarint(bytes, offset);
            offset = length.nextOffset;
            const size = Number(length.value);
            if (!Number.isSafeInteger(size) || offset + size > bytes.length)
                throw new Error('Invalid protobuf length-delimited field');
            rawValue = bytes.slice(offset, offset + size);
            value = rawValue;
            offset += size;
        }
        else if (wireType === 5) {
            if (offset + 4 > bytes.length)
                throw new Error('Truncated fixed32 protobuf field');
            rawValue = bytes.slice(offset, offset + 4);
            value = new DataView(rawValue.buffer, rawValue.byteOffset).getUint32(0, true);
            offset += 4;
        }
        else {
            throw new Error(`Unsupported protobuf wire type ${wireType} at offset ${start}`);
        }
        fields.push({ fieldNumber, wireType, value, rawValue, raw: bytes.slice(start, offset) });
    }
    return fields;
};

export const inspectProto = input => decodeProtoFields(input).map(({ fieldNumber, wireType, value, raw }) => ({
    fieldNumber,
    wireType,
    value: value instanceof Uint8Array ? new Uint8Array(value) : value,
    raw
}));

const knownFieldNumbers = type => {
    if (!type || typeof type.encode !== 'function')
        throw new TypeError('type must be a generated protobuf message type');
    const tags = String(type.encode).matchAll(/\.uint32\((\d+)\)/g);
    return new Set([...tags].map(match => Number(match[1]) >>> 3));
};

/**
 * A generated-message envelope that keeps fields unknown to the pinned WAProto schema.
 * Unknown fields are retained as their original wire bytes and appended after known fields
 * when re-encoded. This is intentionally top-level; nested envelopes can be composed.
 */
export class ExperimentalProtoEnvelope {
    constructor(type, message, unknownFields = []) {
        if (!type || typeof type.encode !== 'function' || typeof type.decode !== 'function')
            throw new TypeError('type must be a generated protobuf message type');
        this.type = type;
        this.message = message;
        this.unknownFields = unknownFields.map(field => ({
            ...field,
            raw: new Uint8Array(field.raw)
        }));
    }

    static decode(type, input) {
        const bytes = asBytes(input);
        const fields = decodeProtoFields(bytes);
        const known = knownFieldNumbers(type);
        return new ExperimentalProtoEnvelope(
            type,
            type.decode(bytes),
            fields.filter(field => !known.has(field.fieldNumber))
        );
    }

    encode() {
        return concat([
            typeEncode(this.type, this.message),
            ...this.unknownFields.map(field => asBytes(field.raw))
        ]);
    }

    hasUnknownFields() { return this.unknownFields.length > 0; }
    fieldNumbers() { return this.unknownFields.map(field => field.fieldNumber); }
}

const typeEncode = (type, message) => type.encode(message).finish();

export const decodeExperimentalMessage = (type, input) => ExperimentalProtoEnvelope.decode(type, input);
export const encodeExperimentalMessage = envelope => {
    if (!(envelope instanceof ExperimentalProtoEnvelope))
        throw new TypeError('Expected ExperimentalProtoEnvelope');
    return envelope.encode();
};

export class ExperimentalProtoRegistry {
    #codecs = new Map();

    register(name, codec) {
        if (!name || typeof name !== 'string')
            throw new TypeError('A codec name is required');
        if (!codec || typeof codec.encode !== 'function' || typeof codec.decode !== 'function')
            throw new TypeError('A codec must provide encode(value) and decode(bytes) functions');
        if (this.#codecs.has(name))
            throw new Error(`Experimental codec already registered: ${name}`);
        this.#codecs.set(name, Object.freeze({ ...codec, name }));
        return this;
    }

    registerProtobuf(name, type) {
        if (!type || typeof type.encode !== 'function' || typeof type.decode !== 'function')
            throw new TypeError('type must be a protobufjs generated message type');
        return this.register(name, {
            encode: value => type.encode(type.fromObject ? type.fromObject(value) : value).finish(),
            decode: bytes => type.decode(bytes),
            type
        });
    }

    unregister(name) { return this.#codecs.delete(name); }
    has(name) { return this.#codecs.has(name); }
    get(name) { return this.#codecs.get(name); }
    list() { return [...this.#codecs.keys()]; }

    encode(name, value) {
        const codec = this.#codecs.get(name);
        if (!codec)
            throw new Error(`Unknown experimental codec: ${name}`);
        return asBytes(codec.encode(value));
    }

    decode(name, bytes) {
        const codec = this.#codecs.get(name);
        if (!codec)
            throw new Error(`Unknown experimental codec: ${name}`);
        return codec.decode(asBytes(bytes));
    }
}

export const experimentalProto = new ExperimentalProtoRegistry();

/** Build a generated WAProto.Message from a currently known message container. */
export const createExperimentalMessage = (messageType, value) => {
    if (!messageType || typeof messageType !== 'string')
        throw new TypeError('messageType is required');
    const message = proto.Message.fromObject({ [messageType]: value });
    if (!(messageType in message))
        throw new Error(`Unknown WAProto.Message field: ${messageType}. Register its generated type or add the schema first.`);
    return {
        message,
        encoded: proto.Message.encode(message).finish(),
        decoded: proto.Message.decode(proto.Message.encode(message).finish()),
        messageType
    };
};

/** Opt-in helper: use the fork's normal encrypted relay after constructing a proto shape. */
export const sendExperimentalMessage = async (sock, jid, messageType, value, options = {}) => {
    if (!sock || typeof sock.sendMessage !== 'function')
        throw new TypeError('sock must be a Baileys socket');
    const built = createExperimentalMessage(messageType, value);
    const content = { [messageType]: built.message[messageType] };
    return sock.sendMessage(jid, content, options);
};

export const encodeExperimental = (name, value) => experimentalProto.encode(name, value);
export const decodeExperimental = (name, bytes) => experimentalProto.decode(name, bytes);
//# sourceMappingURL=experimental.js.map
