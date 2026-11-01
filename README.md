# opencli-ai-plugins

Use your **AI subscriptions from the command line** — Google AI Pro/Ultra (Gemini, Flow) and
MiniMax — instead of paying for API calls.

These are [opencli](https://github.com/jackwener/opencli) plugins. opencli drives the browser
(or desktop app) you are already signed in to, so generations come out of your subscription quota.
The command surface is inspired by Google's [gemini-api-cli](https://github.com/google-gemini/gemini-api-cli):
a prompt goes in, a file lands on disk, and the output is JSON that an agent such as Claude Code or
Codex can read.

```bash
opencli flow image "a watercolor fox reading a book" --ratio 3:4 --model nano-banana-pro
opencli gemini video "a paper boat drifting down a rainy street, cinematic"
opencli minimax-code video "a white egret takes off from a misty lake at dawn" --model hailuo-2.3
```

## Plugins

| Plugin | Service | Commands |
|---|---|---|
| [`gemini-pro`](./gemini-pro) | Gemini web app + [Google Flow](https://flow.google.com) (Google AI Pro/Ultra) | `gemini video`, `gemini video-get`, `flow image`, `flow video`, `flow projects`, `flow media`, `flow download` |
| [`minimax-code`](./minimax-code) | MiniMax Code desktop app (Electron, over CDP) | `minimax-code video`, `state`, `screenshot` |

What you can generate:

- **Images**: Nano Banana 2.1 / Pro / 2 Lite in Flow. 5 aspect ratios, 1–4 images per run, reference images (this covers what Whisk used to do), 1K originals.
- **Video, Google**: Veo in the Gemini app (16:9 or 9:16, optional image-to-video). Veo 3.1 Lite / Fast / Quality or Omni in Flow.
- **Video, MiniMax**: MiniMax H3 / H3-Max / Hailuo-2.3. 6 aspect ratios, 768P–2K, 5–15 s, reference images.

opencli's built-in commands keep working alongside, for example `gemini ask`, `gemini image`,
`gemini deep-research` and `notebooklm …`.

## Quick start

```bash
# 1. opencli (Node >= 20.18.1) + the OpenCLI Chrome extension
npm i -g @jackwener/opencli
opencli doctor                      # should report extensionConnected: true

# 2. install the plugins from a clone
git clone https://github.com/xiaopeng-ye/opencli-ai-plugins
cd opencli-ai-plugins
opencli plugin install file://$(pwd)/gemini-pro
opencli plugin install file://$(pwd)/minimax-code

# 3. sign in to gemini.google.com / flow.google.com in Chrome, then
opencli flow projects
opencli gemini video --help
```

MiniMax Code needs a debugging port. See [minimax-code/README.md](./minimax-code/README.md).

Every command returns opencli's JSON envelope (`{"ok": true, "data": [...]}`) with the saved file
paths. Use `-f table|yaml|md|csv` for other formats, and `<command> --help -f json` for
machine-readable arguments.

## How it works

Nothing here calls an official API. Each command automates the real web or desktop UI:

1. Open or reuse a tab in your Chrome. For MiniMax, attach to the app over CDP.
2. Set the mode, model, aspect ratio, duration and reference images, then send the prompt.
3. Poll until the media is ready.
4. Download the original file using your browser cookies.

Some details are worth knowing:

- Flow's send button only accepts trusted input, so `flow image|video` brings its tab to the front.
  Don't run two of these commands at the same time.
- Generations use your plan's limits: Gemini's daily video quota, Flow credits, MiniMax credits.
- UI automation breaks when the sites change. Re-run with `--trace retain-on-failure` and look
  at the screenshot in the trace directory.

Developer notes (selectors, gotchas, testing rules) are in [AGENTS.md](./AGENTS.md).

## Disclaimer

This is an unofficial, personal project. It is not affiliated with or endorsed by Google or MiniMax.
Automating consumer products may conflict with their terms of service. You use it at your own risk,
including the risk of rate limits or account restrictions. Only upload content you have the rights to.

## License

[MIT](./LICENSE)
