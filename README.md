# flash-anzan-core

A framework-agnostic TypeScript core for flash mental-arithmetic games:
numbers flash one after another and the player answers their sum.

The core holds the game logic only — seeded number generation, timing,
session flow, answer checking and replay codes — and no rendering, so the
same code runs in browsers, mobile WebViews and desktop shells. Game
variants plug in their own _representation_ of each number (digits,
pictures, objects to count, …).

Status: early development.

## Install

Each release attaches a prebuilt package to its
[GitHub release](https://github.com/pon-pokapoka/flash-anzan-core/releases):

```sh
npm install https://github.com/pon-pokapoka/flash-anzan-core/releases/download/v0.1.0/flash-anzan-core-0.1.0.tgz
```

While the repository is private, that URL needs access: download the
tarball with `gh release download v0.1.0 -R pon-pokapoka/flash-anzan-core`
and install the local file instead. Each release also carries
`SHA256SUMS` and, once the repository is public, a build provenance attestation
(`gh attestation verify <tarball> -R pon-pokapoka/flash-anzan-core`); the
lockfile then pins the tarball's integrity.

## Use

```ts
import { createSession, digitRepresentation } from 'flash-anzan-core';

const session = createSession({
  seed: 'any seed',
  sequence: { source: { kind: 'digits', digits: 1 }, count: 10, noAdjacentRepeat: true },
  schedule: { timing: { kind: 'total', totalMs: 5000 }, countdown: { steps: 3, stepMs: 1000 } },
  representation: digitRepresentation,
});

session.subscribe((state) => render(state)); // your renderer: phase, countdown, shown, result, …
session.start(performance.now());
const loop = (now: number) => {
  session.tick(now);
  const { phase } = session.getState();
  if (phase === 'countdown' || phase === 'flashing') requestAnimationFrame(loop);
};
requestAnimationFrame(loop);
// later: session.answer(inputText, performance.now());
```

A game variant supplies its own `Representation` (an id, the values it can
show, and `present(value, rng)` returning what to draw); see
`src/representation.ts`.

For a study mode, `createDeck` deals flash cards from a group: `shuffle`
deals each card once in a random order (then `draw()` returns null), and
`random` draws any card each time, so cards may repeat and the deck never
runs out: draw one when the player asks for the next card.

```ts
import { createDeck, createRng } from 'flash-anzan-core';

const deck = createDeck([1, 2, 3, 4, 5], 'shuffle', createRng('any seed'));
for (let card = deck.draw(); card !== null; card = deck.draw()) show(card);
```

Cards can be anything but null or undefined. A deck can't be reset: to deal
again, make a new one from a fresh seed or a fork (`rng.fork('pass-2')`).

## License

[MIT](LICENSE)
