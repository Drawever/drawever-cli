---
name: drawever
description: Make or edit pictures, 5-second videos and voice-overs with the Drawever CLI (npx drawever). Use when the user wants an image generated, a photo edited, an anime, Ghibli or manga version of a photo, a background removed, a picture upscaled, an old photo restored or colorized, hair color changed, a sketch turned into art, a short video from text or a picture, text read aloud as an MP3, or captions added to a video. Also use when a project needs a picture file, such as a hero image, a product cutout, an icon or an illustration.
---

# Drawever

`drawever` runs Drawever's AI tools from the terminal. Each run spends credits from the user's Drawever account, saves the result as a file, and prints that file's path on stdout. Progress and errors go to stderr.

## Before the first run

- Check that a key works: `npx -y drawever credits` prints something like `48 credits`.
- With no key, ask the user to create one at https://www.drawever.com/studio/account#api-keys and then run `npx drawever login` in their own terminal, or set `DRAWEVER_API_KEY`. Never ask the user to paste a key into the chat.
- A key only works on an account that has bought credits. Credits come in one-time packs: https://www.drawever.com/pricing

## Commands

| What | Command | Credits |
|---|---|---|
| Picture from a description | `npx -y drawever image "<description>" --ratio 16:9 -o public/hero.png` | 1, or 3 with `--pro` |
| Edit a picture | `npx -y drawever edit photo.jpg "make the sky stormy"` | 1, or 3 with `--pro` |
| Photo to anime art | `npx -y drawever anime photo.jpg --style ghibli` | 1, or 3 with `--pro` |
| Remove the background | `npx -y drawever remove-bg product.jpg -o product.png` | 2 |
| Upscale | `npx -y drawever upscale small.png --scale x4` | 1 |
| Restore an old photo | `npx -y drawever restore old.jpg` | 3 |
| Colorize an old photo | `npx -y drawever colorize old.jpg` | 3 |
| Change hair color | `npx -y drawever hair me.jpg --color red` | 1, or 3 with `--pro` |
| Sketch to artwork | `npx -y drawever enhance sketch.png --style watercolor` | 1, or 3 with `--pro` |
| 5-second video with sound | `npx -y drawever video "<description>" --image first-frame.jpg` | 7, or 15 with `--pro` (1080p) |
| Text to speech (MP3) | `npx -y drawever speak "<text>" --voice English_expressive_narrator` | 1 per 150 characters |
| Captions on a video | `npx -y drawever captions talk.mp4 --style ocean` | 3 |

Every option and its choices: `npx -y drawever tools <command>`. The anime styles are anime, 3d, ghibli, manga, comic, cgi and neonsketch. The ratios are 1:1, 16:9, 9:16, 4:3, 3:4, 3:2 and 2:3. The voices: `npx -y drawever tools speak`.

## Options

- `-o, --out <file|folder>`: where to save the result. The default is the current folder. The extension always matches the real file type, so read the printed path. An existing file is never replaced unless you add `--force`.
- `--pro`: better results for more credits. Use the default for drafts and `--pro` for final assets.
- `--json`: prints `{ file, credits, remainingCredits, link?, expiresAt? }`, and errors as `{ error: { code, message } }`.
- `--no-wait`: prints a job id at once. Then `npx -y drawever job <id>` waits for the result and saves it. Use it for video, which takes 1 to 3 minutes.
- Inputs can be a local file, a public https link, or a data URL. Pictures can be up to 25 MB.

## Good practice

- Make one run per result the user asked for, then look at the file before making more. Every run costs the user credits.
- Describe pictures plainly: the subject, the setting, the style, the light, and what the picture is for. Pick the ratio for the place it will go: 16:9 for hero images and banners, 1:1 for avatars and social posts, 9:16 for phone screens and stories.
- `INSUFFICIENT_CREDITS`: stop and tell the user. They can buy credits at https://www.drawever.com/studio/checkout
- `CONTENT_MODERATED` or another refusal: change the request rather than repeating it. The API refuses adult and harmful content.
- `RATE_LIMITED`: run at most 3 jobs at a time.
