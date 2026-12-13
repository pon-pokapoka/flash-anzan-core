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

## Use

```ts
import { createSession, digitRepresentation } from 'flash-anzan-core';

const session = createSession({
  seed: 'any seed',
  sequence: { source: { kind: 'digits', digits: 1 }, count: 10, noAdjacentRepeat: true },
  schedule: { timing: { kind: 'total', totalMs: 5000 }, countdown: { steps: 3, stepMs: 1000 } },
  representation: digitRepresentation,
});

session.subscribe((state) => render(state)); // phase, countdown, shown, result, …
session.start(performance.now());
const loop = (now: number) => {
  session.tick(now);
  requestAnimationFrame(loop);
};
requestAnimationFrame(loop);
// later: session.answer(inputText, performance.now());
```

A game variant supplies its own `Representation` (an id, the values it can
show, and `present(value, rng)` returning what to draw); see
`src/representation.ts`.

## License

[MIT](LICENSE)
