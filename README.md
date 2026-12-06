# baileys — boyde1317-byte fork

Baileys 0.3.18 (multi-device WhatsApp Web) plus a rich message layer: interactive cards,
native-flow buttons, AI rich responses, and self-hosted A2UI surfaces that render natively
in WhatsApp without a Meta Flow behind them.

**Version:** `0.3.18-r21` · **Module:** ESM only, Node >= 20 · **License:** MIT

Install from GitHub (pin a tag, not `main`):

```bash
npm install github:boyde1317-byte/baileys#v0.3.18-r21
```

```js
import makeWASocket, { useMultiFileAuthState, DisconnectReason } from 'baileys';
```

## Connect

```js
import makeWASocket, { useMultiFileAuthState, DisconnectReason, Browsers } from 'baileys';

const { state, saveCreds } = await useMultiFileAuthState('session');
const sock = makeWASocket({ auth: state, browser: Browsers.ubuntu('Chrome') });

sock.ev.on('creds.update', saveCreds);
sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
  if (qr) console.log('scan:', qr);
  if (connection === 'close') {
    const code = lastDisconnect?.error?.output?.statusCode;
    if (code !== DisconnectReason.loggedOut) connect(); // 401 = logged out, do not retry
  }
});
```

`sock.sendMessage(jid, content, options)` covers almost everything below. The content key you
pass decides the message type. `jid` is `1234@s.whatsapp.net`, `123-456@g.us`, or `123@newsletter`; pass `{ quoted: msg }` in the third argument to reply.

## Experimental protobuf lab

This fork also exposes an opt-in wire-level toolkit for exploring message shapes that are not
yet represented by a generated `WAProto` type in a downstream fork. It does not change ordinary
message serialization or silently send unknown fields. Use `inspectProto` to inspect captured
protobuf bytes, register a codec for a discovered shape, and use `createExperimentalMessage` to
round-trip a currently known `WAProto.Message` container before sending it through the normal
encrypted relay:

```js
import {
  inspectProto, experimentalProto,
  createExperimentalMessage, sendExperimentalMessage
} from 'baileys';

const fields = inspectProto(capturedBytes);
console.log(fields.map(({ fieldNumber, wireType }) => ({ fieldNumber, wireType })));

experimentalProto.register('my-experimental-payload', {
  encode: value => new TextEncoder().encode(JSON.stringify(value)),
  decode: bytes => JSON.parse(new TextDecoder().decode(bytes))
});

const payloadBytes = experimentalProto.encode('my-experimental-payload', { version: 1 });
const decoded = experimentalProto.decode('my-experimental-payload', payloadBytes);

// The messageType must already exist on WAProto.Message. This keeps the escape hatch
// compatible with Baileys' normal encryption, retry, and relay pipeline.
const built = createExperimentalMessage('interactiveMessage', {
  body: { text: 'Experimental shape' }
});
await sendExperimentalMessage(sock, jid, 'interactiveMessage', {
  body: { text: 'Experimental shape' }
});
```

For genuinely new field numbers, use `encodeProtoFields` and `decodeProtoFields` to study and
preserve raw wire fields, then add a generated schema and codec once the shape has been verified.
Unknown fields are never invented or attached to a normal message automatically.

To keep a payload received from a newer client intact while this fork's generated schema is
older, use `ExperimentalProtoEnvelope`:

```js
import { proto, decodeExperimentalMessage, encodeExperimentalMessage } from 'baileys';

const envelope = decodeExperimentalMessage(proto.Message, capturedMessageBytes);
console.log(envelope.fieldNumbers()); // top-level fields unknown to this WAProto build

envelope.message.conversation = 'updated known field';
const preservedBytes = encodeExperimentalMessage(envelope);
```

Known fields are re-encoded by the generated type; unknown fields are retained as their original
wire bytes and appended after them. For nested unknown payloads, compose envelopes at the
corresponding generated message type.

## Sending message types

### Text, edits, reactions

```js
await sock.sendMessage(jid, { text: 'hello' });
await sock.sendMessage(jid, { text: 'with link preview', linkPreview: undefined }); // undefined = auto
await sock.sendMessage(jid, { edit: sent.key, text: 'fixed typo' });
await sock.sendMessage(jid, { react: { text: '👍', key: sent.key } });  // '' removes it
await sock.sendMessage(jid, { delete: sent.key });
await sock.sendMessage(jid, { forward: msg, force: true });
```

### Media

```js
await sock.sendMessage(jid, { image: { url: './art.jpg' }, caption: '*caption*' });
await sock.sendMessage(jid, { video: { url: './clip.mp4' }, caption: 'clip', gifPlayback: true });
await sock.sendMessage(jid, { audio: { url: './voice.ogg' }, mimetype: 'audio/ogg; codecs=opus', ptt: true });
await sock.sendMessage(jid, { document: { url: './file.pdf' }, fileName: 'file.pdf', mimetype: 'application/pdf' });
await sock.sendMessage(jid, { sticker: { url: './st.webp' } });
await sock.sendMessage(jid, { image: { url: './a.jpg' }, viewOnce: true });
await sock.sendMessage(jid, { album: [{ image: { url: './1.jpg' } }, { image: { url: './2.jpg' } }] }); // 2+ items
```

### Buttons and lists

```js
// legacy buttons (buttonsMessage)
await sock.sendMessage(jid, {
  text: 'Pick one', footer: 'footer',
  buttons: [{ id: 'yes', text: 'Yes' }, { url: 'https://example.com', text: 'Site' }]
});

// list message
await sock.sendMessage(jid, {
  text: 'Choose', buttonText: 'Open list',
  sections: [{ title: 'Group', rows: [{ title: 'Row', description: 'desc', id: 'r1' }] }]
});

// hydrated template buttons
await sock.sendMessage(jid, { text: 'Template', templateButtons: [{ url: 'https://example.com', text: 'Go' }] });
```

### Native flow buttons — `nativeFlow`

The modern button format. Give each button a sugar key and the fork builds `name` +
`buttonParamsJson` for you; a literal `{ name, paramsJson }` pair passes through untouched.

```js
await sock.sendMessage(jid, {
  text: 'NEXORA', footer: 'v1.0',
  nativeFlow: [
    { text: 'Open site', url: 'https://example.com' },
    { text: 'Copy code', copy: 'NEXORA-2026' },
    { text: 'Call', call: '+233533416608' },
    { text: 'Menu', sections: [{ title: 'Menu', rows: [{ title: 'Ping', id: 'ping' }] }] }
  ]
});
```

| Sugar key | CTA sent | Notes |
| --- | --- | --- |
| `id` | `quick_reply` | plain reply button |
| `url` | `cta_url` | adds `merchant_url`, `landing_page_url` |
| `copy` | `cta_copy` | `copy_code` |
| `call` | `cta_call` | `phone_number` |
| `sections` | `single_select` | opens a picker |
| `flow` | `flow` | `{ id, token, action, payload }` — needs a real Meta Flow |
| `galaxyBar` | `galaxy_message` | Flows-branded bar, no flow behind it (see below) |
| `location` / `phone` | `cta_request_location` / `cta_request_phone` | asks the user |
| `sendLocation` | `send_location` | |
| `subscribe` / `address` / `openChat` | `cta_subscribe` / `address_message` / `cta_open_chat` | |
| `reminder` / `cancelReminder` | `cta_reminder` / `cta_cancel_reminder` | |
| `signIn` / `signUp` / `signContract` | `cta_sign_in` / `cta_sign_up` / `cta_sign_contract` | |
| `payment` / `completePayment` / `reviewAndPay` / `paymentVerification` | `cta_payment` / `cta_complete_payment` / `cta_review_and_pay` / `cta_payment_verification` | |
| `schedule` / `copyAddress` / `amazonLink` / `deleteMessage` / `targetCta` | `cta_schedule` / `cta_copy_address` / `cta_amazon_link` / `cta_delete_message` / `target` | |
| `{ name, paramsJson }` | your own | raw passthrough, never gated |

Verified CTAs are `quick_reply`, `cta_copy`, `cta_url`, `cta_call`, `single_select`,
`cta_request_location`, `cta_request_phone`, `send_location`, `flow`, `cta_reminder`,
`cta_cancel_reminder`, `address_message`, `galaxy_message`. Anything else throws unless you
pass `experimentalCta: true` (message) or `experimental: true` (button). That gate exists
because an unverified CTA can get the whole message rejected.

**The galaxy bar needs company.** A bare `galaxy_message` renders nothing on device. It needs
`limited_time_offer` + `bottom_sheet` in `messageParamsJson`, and the fork attaches both
automatically whenever a `galaxyBar` button is present. Two stub buttons
(`single_select`, `call_permission_request`) ahead of it widen the button budget:

```js
await sock.sendMessage(jid, {
  text: 'Panel', footer: 'tap below',
  nativeFlow: [
    { text: 'Menu', sections: [{ title: 'Menu', rows: [{ title: 'Ping', id: 'ping' }] }] },
    { galaxyBar: { cta: 'Open panel' } },     // flow_id defaults to '.x7'
    { text: 'Channel', url: 'https://whatsapp.com/channel/...' }
  ]
});
```

### A2UI surfaces — `a2ui`

Composes an A2UI v0.9 surface locally and ships it in `InteractiveMessage.bloksWidget`. The
client renders it as native components (columns, cards, images, buttons), so no Meta-hosted
Flow, no WABA, no `flow_id`. Nothing about this path depends on Meta tooling.

```js
import { a2uiColumn, a2uiCard, a2uiText, a2uiDivider, a2uiImage, a2uiUrlButton } from 'baileys';

await sock.sendMessage(jid, {
  a2ui: {
    title: 'NEXORA',
    subtitle: 'A2UI',
    text: 'fallback body for clients that cannot render the widget',
    footer: 'built locally',
    components: [
      a2uiColumn('root', ['banner', 'facts', 'rule', 'open']),
      a2uiImage('banner', 'https://picsum.photos/800/300'),
      a2uiCard('facts', 'facts_inner'),
      a2uiColumn('facts_inner', ['heading', 'rule']),
      a2uiText('heading', 'Quick facts', 'h3'),
      a2uiDivider('rule'),
      a2uiText('label', 'Open the repo'),
      a2uiUrlButton('open', 'label', 'https://github.com/boyde1317-byte/NEXORA-MD')
    ],
    buttons: [{ text: 'Repo', url: 'https://github.com/boyde1317-byte/NEXORA-MD' }],
    viewOnce: false
  }
});
```

Options: `components` (required), `uuid`, `surfaceId`, `catalogId`, `version`, `title`,
`subtitle`, `text`/`caption`, `footer`, `image`/`video` (header media), `buttons` (same sugar
as `nativeFlow`), `contextInfo`, `viewOnce`, `bloksWidget: false` (send the envelope without
the widget, for A/B-ing), `experimentalCta`.

The full v0.9 basic catalog is covered, including the input components that turn a surface
into a form:

| Component | Builder | Notes |
| --- | --- | --- |
| Column / Row | `a2uiColumn(id, children, { justify, align })` | layout, takes `spaceBetween` etc. |
| List | `a2uiList(id, children, { direction, listStyle, align })` | `ordered` / `unordered` |
| Card | `a2uiCard(id, child)` | one child, wrap layouts yourself |
| Text | `a2uiText(id, value, variant)` | `h1`–`h5`, `caption`, `body` |
| Icon | `a2uiIcon(id, name)` | catalog icon names, e.g. `calendarToday` |
| Image | `a2uiImage(id, url, { variant, fit, description })` | |
| Video | `a2uiVideo(id, url)` | |
| AudioPlayer | `a2uiAudio(id, url, { description })` | |
| Divider | `a2uiDivider(id, { axis })` | |
| Tabs | `a2uiTabs(id, [{ title, child }])` | each tab body is a component id |
| Modal | `a2uiModal(id, { trigger, content })` | `trigger` opens `content` |
| Button | `a2uiButton(id, child, action, { variant })` | `child` is the label component |
| Button (URL) | `a2uiUrlButton(id, child, url, { variant })` | sugar over `a2uiOpenUrl` |
| TextField | `a2uiTextField(id, label, { variant, value, validationRegexp })` | |
| CheckBox | `a2uiCheckBox(id, label, value)` | |
| ChoicePicker | `a2uiChoicePicker(id, { options, value, variant, displayStyle })` | chips or checkboxes |
| Slider | `a2uiSlider(id, { label, min, max, value })` | |
| DateTimeInput | `a2uiDateTimeInput(id, { value, enableDate, enableTime, min, max })` | |

Actions are plain `{ call, args }`: `a2uiAction('openUrl', { url })` or the `a2uiOpenUrl(url)`
sugar. `A2UI.components` lists the catalog names, and anything outside them is rejected by
`validateA2uiComponents` instead of silently dying on the device.

```js
import { a2uiColumn, a2uiText, a2uiTextField, a2uiSlider, a2uiCheckBox, a2uiChoicePicker,
         a2uiDateTimeInput, a2uiButton, a2uiAction } from 'baileys';

const components = [
  a2uiColumn('root', ['title', 'name', 'guests', 'when', 'pick', 'agree', 'goText', 'go']),
  a2uiText('title', 'Book a table', 'h3'),
  a2uiTextField('name', 'Name'),
  a2uiSlider('guests', { label: 'Guests', min: 1, max: 8, value: 2 }),
  a2uiDateTimeInput('when', { value: '2026-11-20', enableDate: true }),
  a2uiChoicePicker('pick', { label: 'Seating', options: ['Window', 'Patio'], value: ['Window'],
                             variant: 'mutuallyExclusive', displayStyle: 'chips' }),
  a2uiCheckBox('agree', 'I agree to the terms', false),
  a2uiText('goText', 'Book now'),
  a2uiButton('go', 'goText', a2uiAction('openUrl', { url: 'https://example.com/book' }), { variant: 'primary' })
];
```

Three rules the device enforces:

1. **Exactly one `root` component.** Validation walks down from it; a duplicate root makes
   children unreachable and the widget dies with `A2UIValidationException`.
2. **Every `child`/`children` entry must exist** in the component array. Use pre-flight
   `validateA2uiComponents(components)` → `{ ok, errors }`.
3. **`Header.bloksWidget` and header media are mutually exclusive** (same oneof). A widget card
   and an image header cannot ride the same message.

Builders and helpers are exported both flat and as a namespace:

```js
import { A2UI, buildA2uiSurface, buildBloksWidget, bloksWidgetSupport } from 'baileys';

A2UI.supported();                 // does the pinned proto carry BloksWidget?
A2UI.surface({ components });     // { version, createSurface: { surfaceId, catalogId, components } }
A2UI.widget(surface);             // proto BloksWidget (undefined instead of throwing)
A2UI.attach(interactiveMessage, surface);
```

Attaching to a hand-built interactive message works too, `bloksWidget` accepts a finished
widget, a surface, or a bare component array:

```js
await sock.sendMessage(jid, {
  text: 'card', nativeFlow: [{ text: 'Open', url: 'https://example.com' }],
  bloksWidget: [{ id: 'root', component: 'Column', children: ['t'] }, { id: 't', component: 'Text', text: 'hi' }]
});
```

### AI rich responses — `richResponse`

Renders the bot-forwarded AI card (markdown, tables, code, LaTeX, images, reels, widgets).
`unifiedResponse.data` is base64 — that is the working convention, not the raw form.

```js
await sock.sendMessage(jid, {
  richResponse: [
    { text: '## Hello' },
    { code: 'const a = 1;', language: 'javascript' },
    { inlineImage: 'https://picsum.photos/600/300' }
  ],
  text: 'fallback text'
});
```

Available submessage keys: `text`, `code`, `items`, `inlineImage`, `inlineVideo`, `gridImage`,
`latex`, `dynamic`, `table`, `links`, `posts`, `products`, `suggested`. The last four only route
to the rich builder when you pass `rich: true`.

For the full shapes use the generators in `lib/Utils/rich-message-utils.js`. They return
`{ message, messageId }`, ready to relay:

```js
import { generateTableContent, generateCodeBlockContent } from 'baileys';

const { message, messageId } = generateTableContent('Sales', ['#', 'Item'], [['1', 'Tea']]);
await sock.relayMessage(jid, message, { messageId });
```

`generate*` are V1 (submessage-based, embeds a base64 `unifiedResponse`); `generate*V2` are the
Meta AI format and take the compact table string form (`[title, 'a|b', '1|Tea;;2|Cake']`).
`captureUnifiedResponse(msg)` + `generateUnifiedResponseContent(quoted, captured)` round-trip an
existing rich message.

### Carousels, products, misc

```js
await sock.sendMessage(jid, {
  text: 'picks',
  cards: [{ title: 'Cup', body: 'glass', footer: 'now', nativeFlow: [{ text: 'Open', url: 'https://example.com' }] }]
});

await sock.sendMessage(jid, { poll: { name: 'Tea or coffee?', values: ['Tea', 'Coffee'], selectableCount: 1 } });
await sock.sendMessage(jid, { event: { name: 'Standup', description: 'daily', startDate: new Date(), extraGuestsAllowed: true } });
await sock.sendMessage(jid, { location: { degreesLatitude: 5.6, degreesLongitude: -0.1 } });
await sock.sendMessage(jid, { contacts: { displayName: 'Ama', contacts: [{ vcard: 'BEGIN:VCARD…' }] } });
await sock.sendMessage(jid, { pin: { type: 1, time: 86400, key: sent.key } });
```

Product and shop cards go through `productHeader` (a product message as the interactive
header), `products`, `catalog`, and `orderText`; see `messages.js` for the field lists.

## Receiving

```js
sock.ev.on('messages.upsert', async ({ messages, type }) => {
  if (type !== 'notify') return;
  const m = messages[0];
  const msg = m.message?.viewOnceMessageV2?.message
    ?? m.message?.ephemeralMessage?.message
    ?? m.message?.documentWithCaptionMessage?.message
    ?? m.message;                                   // unwrap containers first

  const text = msg?.conversation ?? msg?.extendedTextMessage?.text;
  const flow = msg?.interactiveResponseMessage?.nativeFlowResponseMessage;  // list/flow/galaxy answers
  const reply = msg?.buttonsResponseMessage?.selectedButtonId;
  console.log({ text, reply, flow: flow && JSON.parse(flow.paramsJson || '{}') });
});
```

`normalizeMessageContent()` from the package does the same unwrapping.

## Things that cost time

- `unifiedResponse.data` must be **base64**. The raw form renders blank cards.
- Random bytes in `verificationMetadata` get the AI card masked; a harvested proof chain
  renders. Do not "clean up" a working chain.
- Never pass `quoted` into a relayed rich message twice — the generators already embed
  `contextInfo`, and a duplicate at the wrong level makes WhatsApp drop native rendering.
- A header image given as a URL can silently fail to load on the client. Upload it to the WA
  CDN first (`sock.waUploadToServer`) and use the returned path.
- `proto.Message.InteractiveMessage.BloksWidget` exists in this fork (field 8; `Header` field
  10). `bloksWidgetSupport()` answers it at runtime, and `buildBloksWidget()` warns instead of
  skipping quietly, so a missing widget never masquerades as a render bug.
- This repo ships compiled `lib/` only, no TypeScript source. Hand-edit the `.js` and the
  matching `.d.ts` together.
- Media messages often carry `url` on `a.whatsapp.net`, which never resolves. Use their valid
  `directPath`, which now goes to `mmg.whatsapp.net` on its own; a real CDN host on the `url`
  is still honoured.

## Verifying a build

`npm test` (or `npm run verify`) runs `scripts/verify-release.mjs`: an offline suite that builds
one message per rich path through the package's own content pipeline, protobuf-encodes it, and
asserts the shape the device actually depends on.

```bash
npm install --omit=optional && npm test
```

It covers the protocol version, the export surface, `nativeFlow` (`cta_url`, `cta_copy`,
`cta_call`), the `galaxyBar` envelope (`limited_time_offer` + `bottom_sheet` must be present or
the bar renders nothing), A2UI surfaces (exactly one root, every child resolves), the
`botForwardedMessage` + base64 `unifiedResponse` rich response, and the media-host fallback for
`a.whatsapp.net` placeholder URLs. No network and no WhatsApp session, so it runs before every
release and in CI — see `.github/workflows/verify.yml` (node 20/22/24).

## Module format and credits

ESM only (`"type": "module"`), Node >= 20. Peer dependencies (`sharp`/`jimp`, `link-preview-js`,
`audio-decode`, `better-sqlite3`, `mathjax-node`) are optional and only needed by the features
that use them.

Upstream base: `@whiskeysockets/baileys` `7.0.0-rc14`, plus the post-rc14 media-host fix
(`a.whatsapp.net` placeholder URLs must download from `mmg.whatsapp.net`). The advertised
protocol version is `2.3000.1044479778`, ahead of rc14's `2.3000.1043857760`; WhatsApp's
check-update reports it as neither below soft nor below hard minimum.

Fork of [WhiskeySockets/Baileys](https://github.com/WhiskeySockets/Baileys). The rich message
layer builds on work by Lia (elaiana), whose note in `lib/Utils/rich-message-utils.js` must be
kept. MIT licensed.
