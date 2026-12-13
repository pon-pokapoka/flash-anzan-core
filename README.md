# flash-anzan-core

A framework-agnostic TypeScript core for flash mental-arithmetic games:
numbers flash one after another and the player answers their sum.

The core holds the game logic only — seeded number generation, timing,
session flow, answer checking and replay codes — and no rendering, so the
same code runs in browsers, mobile WebViews and desktop shells. Game
variants plug in their own *representation* of each number (digits,
pictures, objects to count, …).

Status: early development.

## License

[MIT](LICENSE)
