import { proto } from '../../WAProto/index.js';

export type ProtoBytes = Uint8Array | ArrayBuffer | ArrayBufferView | string;
export type ProtoWireType = 0 | 1 | 2 | 5;

export interface ProtoField {
    fieldNumber: number;
    wireType?: ProtoWireType;
    value: number | bigint | ProtoBytes;
}

export interface DecodedProtoField {
    fieldNumber: number;
    wireType: ProtoWireType;
    value: number | bigint | Uint8Array;
    rawValue: Uint8Array;
    raw: Uint8Array;
}

export interface ExperimentalCodec<T = unknown, R = unknown> {
    encode(value: T): ProtoBytes;
    decode(bytes: Uint8Array): R;
}

export function encodeVarint(value: number | bigint): Uint8Array;
export function encodeProtoFields(fields: ProtoField[] | Record<number, number | bigint | ProtoBytes>): Uint8Array;
export function decodeProtoFields(input: ProtoBytes): DecodedProtoField[];
export function inspectProto(input: ProtoBytes): Array<Pick<DecodedProtoField, 'fieldNumber' | 'wireType' | 'value' | 'raw'>>;

export class ExperimentalProtoEnvelope<T = unknown> {
    constructor(type: { encode(value: T): { finish(): Uint8Array }; decode(bytes: Uint8Array): T }, message: T, unknownFields?: DecodedProtoField[]);
    readonly type: { encode(value: T): { finish(): Uint8Array }; decode(bytes: Uint8Array): T };
    message: T;
    unknownFields: DecodedProtoField[];
    static decode<T>(type: { encode(value: T): { finish(): Uint8Array }; decode(bytes: Uint8Array): T }, input: ProtoBytes): ExperimentalProtoEnvelope<T>;
    encode(): Uint8Array;
    hasUnknownFields(): boolean;
    fieldNumbers(): number[];
}

export function decodeExperimentalMessage<T>(type: { encode(value: T): { finish(): Uint8Array }; decode(bytes: Uint8Array): T }, input: ProtoBytes): ExperimentalProtoEnvelope<T>;
export function encodeExperimentalMessage<T>(envelope: ExperimentalProtoEnvelope<T>): Uint8Array;

export class ExperimentalProtoRegistry {
    register<T, R>(name: string, codec: ExperimentalCodec<T, R>): this;
    registerProtobuf<T>(name: string, type: { encode(value: T): { finish(): Uint8Array }; decode(bytes: Uint8Array): unknown; fromObject?(value: T): T }): this;
    unregister(name: string): boolean;
    has(name: string): boolean;
    get(name: string): ExperimentalCodec | undefined;
    list(): string[];
    encode<T>(name: string, value: T): Uint8Array;
    decode<R = unknown>(name: string, bytes: ProtoBytes): R;
}

export const experimentalProto: ExperimentalProtoRegistry;
export function encodeExperimental<T>(name: string, value: T): Uint8Array;
export function decodeExperimental<R = unknown>(name: string, bytes: ProtoBytes): R;

export interface ExperimentalMessageResult {
    message: proto.Message;
    encoded: Uint8Array;
    decoded: proto.Message;
    messageType: string;
}

export function createExperimentalMessage(messageType: string, value: Record<string, unknown>): ExperimentalMessageResult;
export function sendExperimentalMessage(sock: { sendMessage(jid: string, content: unknown, options?: unknown): Promise<proto.WebMessageInfo | undefined> }, jid: string, messageType: string, value: Record<string, unknown>, options?: Record<string, unknown>): Promise<proto.WebMessageInfo | undefined>;
