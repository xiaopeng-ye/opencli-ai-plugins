# opencli-plugin-gemini-pro

Use your **Google AI Pro / Ultra subscription** from the command line through
[opencli](https://github.com/jackwener/opencli): it drives your logged-in Chrome,
so generations use your subscription quota instead of Gemini API billing.

Extends the official `opencli gemini` site and adds a `flow` site:

| Command | What it does |
|---|---|
| `opencli gemini video <prompt>` | Veo video in the Gemini app (16:9 / 9:16, optional reference image) |
| `opencli gemini video-get <url>` | Wait for / download videos of a Gemini conversation (pairs with `--async`) |
| `opencli flow image <prompt>` | Nano Banana images in Google Flow (5 ratios, x1–x4, model choice, reference images) |
| `opencli flow video <prompt>` | Veo 3.1 (Lite / Fast / Quality) or Omni videos in Google Flow |
| `opencli flow projects` | List Flow projects |
| `opencli flow media --project <id>` | List media in a project |
| `opencli flow download [ids] --project <id>` | Download originals (1K images, mp4 videos) |

The built-in commands keep working alongside: `gemini ask`, `gemini image`
(Nano Banana in the Gemini app), `gemini deep-research`, `notebooklm …`.

> Whisk (`labs.google/fx/tools/whisk`) now redirects into Flow. Its
> subject / scene / style remixing maps to `flow image --ref a.png,b.png`.

## Install

```bash
npm i -g @jackwener/opencli          # Node >= 20.18.1
# install the OpenCLI Chrome extension, sign in to your Pro account in Chrome
opencli doctor
opencli plugin install file://$(pwd) # from this directory (symlinked, edits are live)
```

## Examples

```bash
# Gemini app (Veo)
opencli gemini video "a paper boat drifting down a rainy street, cinematic"
opencli gemini video "make the scene come alive" --image ./still.png --ratio 9:16
url=$(opencli gemini video "timelapse of a city at night" --async | jq -r '.data[0].url')
opencli gemini video-get "$url"

# Google Flow
opencli flow image "a watercolor fox reading a book" --ratio 3:4 --count 2 --model nano-banana-pro
opencli flow image "put this character in a snowy forest" --ref ./character.png
opencli flow video "drone shot over a misty fjord at sunrise" --model veo-3.1-fast --project <id>
opencli flow media --project <id> --kind video
opencli flow download --project <id> --kind image --out ./assets
```

Output is opencli's JSON envelope (`{"ok":true,"data":[…]}`); use `-f table|yaml|md|csv` for other formats.

### Model aliases

| Flow `image --model` | Flow `video --model` |
|---|---|
| `nano-banana-2.1`, `nano-banana-pro`, `nano-banana-2-lite` | `omni-flash`, `veo-3.1-lite`, `veo-3.1-fast`, `veo-3.1-quality` |

Any display name shown in Flow's model picker also works (substring match).

## How it works / caveats

- **Gemini video**: new chat → tools menu "Create video" → aspect ratio → send → poll
  until `<video>` renders → download with your browser cookies (Node side, no size limit).
- **Flow**: generation goes through Flow's creation agent (`StreamChat`, guarded by
  reCAPTCHA Enterprise), so the plugin drives the real page. Before each run it saves
  the project's agent settings (auto-confirm = never, ratio, count, model), so those
  settings persist on that project.
- Flow's send button only accepts trusted input → `flow image|video` run in a
  **foreground** window by default; keep it uncovered while submitting.
- Commands that need trusted clicks (`flow image|video`, `gemini video --image`) bring their tab
  to the front; don't run two of them at the same time or they steal focus from each other.
- `--ref` uploads accept Flow's "image usage rights" dialog automatically. Only upload
  content you have rights to.
- `--project new` (default) creates a new project per run; pass `--project <id>` to reuse one.
- Quotas / credits are those of your subscription (Flow credits, Gemini daily video limit).
- Everything is UI automation: Google UI changes can break selectors. Run with
  `--trace retain-on-failure` and inspect the screenshot in the trace dir.

## Disclaimer

Unofficial and not affiliated with Google or MiniMax. Automating consumer products may conflict with their terms of service; use at your own risk. MIT licensed — see [../LICENSE](../LICENSE).
