# drawever

[![Drawever MCP server on Glama](https://glama.ai/mcp/servers/Drawever/drawever-cli/badges/score.svg)](https://glama.ai/mcp/servers/Drawever/drawever-cli) [![Listed on mcpservers.org](https://mcpservers.org/badge.svg)](https://mcpservers.org/servers/drawever/drawever-cli) [![mcptry](https://mcptry.com/badge/com.drawever/drawever)](https://mcptry.com/servers/com.drawever/drawever)

Drawever's AI tools from your terminal, and from AI agents such as Claude Code, Codex, Cursor and Claude Desktop.

Turn a photo into anime, make or edit pictures, remove backgrounds, upscale, restore old photos, make 5-second videos with sound, read text aloud and caption videos. Each run spends credits from your [Drawever](https://www.drawever.com) account. Credits come in one-time packs with no subscription.

```bash
npx drawever image "a cozy bakery storefront at sunrise, photo" --ratio 16:9 -o hero.png
npx drawever anime selfie.jpg --style ghibli
npx drawever remove-bg product.jpg -o product.png
```

Node.js 18 or newer. The package has no dependencies.

## Start

1. Make an API key on your account page: https://www.drawever.com/studio/account#api-keys. Keys work on accounts that have bought credits.
2. Save it on this computer:

   ```bash
   npx drawever login
   ```

   Or set `DRAWEVER_API_KEY` instead.
3. Check it works: `npx drawever credits`

## Commands

| Command | What it does | Credits |
|---|---|---|
| `anime <photo>` | Photo to anime, 3D, Ghibli, manga, comic, CGI or NeonSketch art (`--style`) | 1, or 3 with `--pro` |
| `edit <picture> "<change>"` | Edits a picture from a written instruction, in any language | 1, or 3 with `--pro` |
| `restore <photo>` | Repairs an old photo | 3 |
| `colorize <photo>` | Adds natural color to an old photo | 3 |
| `image "<description>"` | Makes a picture (`--ratio 1:1, 16:9, 9:16, 4:3, 3:4, 3:2, 2:3`) | 1, or 3 with `--pro` |
| `upscale <picture>` | Enlarges and sharpens a picture (`--scale x2` or `x4`) | 1 |
| `remove-bg <picture>` | Cuts out the subject (`--background transparent, blur, white...`) | 2 |
| `hair <photo>` | Changes the hair color (`--color red, blonde, blue...`) | 1, or 3 with `--pro` |
| `enhance <drawing>` | Turns a sketch into finished artwork (`--style watercolor, oil-painting...`) | 1, or 3 with `--pro` |
| `video ["<description>"]` | 5-second video with sound, from a description, a picture (`--image`), or both | 7, or 15 with `--pro` (1080p) |
| `speak "<text>"` | Reads text aloud as an MP3 in one of 300+ voices (`--voice`, `--language`) | 1 per 150 characters |
| `captions <video>` | Adds word-by-word captions (`--style`, `--size`, `--position`) | 3 |

More:

- `drawever tools [<command>]`: every tool, option and choice, such as the voices with `drawever tools speak`.
- `drawever credits`: your credits.
- `drawever job <id>`: the result of a job started with `--no-wait`.
- `drawever run <tool-id> --field value`: any API tool by its id.
- `drawever login` and `drawever logout`.
- `drawever mcp`: runs as an MCP server, as described below.
- `drawever skill install`: installs the skill for Claude Code.

Inputs can be a file on your computer, a public https link, or a data URL. Pictures can be up to 25 MB.

### Options

| Option | |
|---|---|
| `-o, --out <file or folder>` | Where to save the result. The default is the current folder. |
| `--pro` | Drawever Pro: better results for more credits. |
| `--json` | Prints JSON with the file's path, the credits used and the credits left. Errors come as JSON too. |
| `--no-wait` | Starts the job and prints its id; get it later with `drawever job <id>`. |
| `--timeout <seconds>` | How long to wait for a job. The default is 900. |
| `-f, --force` | Replaces a file that is already there. Without it, a new name is used (`photo-anime-2.png`). |
| `-q, --quiet` | No progress messages. |

The saved file's path is the only thing printed on stdout, so scripts can use it:

```bash
cover=$(npx drawever image "minimal book cover, a lighthouse at night" --ratio 2:3 --pro)
```

## With AI agents

### Claude Code

Install the skill, which teaches Claude Code when and how to use the commands:

```bash
npx drawever skill install
```

Or add the MCP server:

```bash
claude mcp add --transport stdio drawever --env DRAWEVER_API_KEY=dw_your_key -- npx -y drawever mcp
```

### Codex

In `~/.codex/config.toml`:

```toml
[mcp_servers.drawever]
command = "npx"
args = ["-y", "drawever", "mcp"]
env = { DRAWEVER_API_KEY = "dw_your_key" }
```

### Claude Desktop, Cursor, Windsurf

In `claude_desktop_config.json`, `~/.cursor/mcp.json` or Windsurf's `mcp_config.json`:

```json
{
  "mcpServers": {
    "drawever": {
      "command": "npx",
      "args": ["-y", "drawever", "mcp"],
      "env": { "DRAWEVER_API_KEY": "dw_your_key" }
    }
  }
}
```

On Windows, use `"command": "cmd"` and `"args": ["/c", "npx", "-y", "drawever", "mcp"]`.

### VS Code

In `.vscode/mcp.json`. VS Code asks for the key once and keeps it:

```json
{
  "inputs": [{ "type": "promptString", "id": "drawever-key", "description": "Drawever API key", "password": true }],
  "servers": {
    "drawever": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "drawever", "mcp"],
      "env": { "DRAWEVER_API_KEY": "${input:drawever-key}" }
    }
  }
}
```

If you ran `drawever login`, you can leave out the `env` part: the server uses the saved key.

### MCP tools

`photo_to_anime`, `image_editor`, `text_to_image`, `image_upscaler`, `background_remover`, `hair_color_changer`, `drawing_enhancer`, `image_to_video`, `text_to_speech`, `video_captions`, `get_job`, `get_credits`, `list_voices`.

Each saves its result as a file and answers with the path. The default folder is `~/Downloads/Drawever`; set `DRAWEVER_OUTPUT_DIR` or pass `output_path` to change it. Small pictures also come back inline, so the assistant can see them. Video takes 1 to 3 minutes. When a call answers with a job id, `get_job` gets the result.

## Settings

| Variable | |
|---|---|
| `DRAWEVER_API_KEY` | Your API key. It wins over the key saved by `drawever login`. |
| `DRAWEVER_OUTPUT_DIR` | Where the MCP server saves results. |
| `DRAWEVER_CONFIG_DIR` | Where `drawever login` keeps the key. The default is `~/.config/drawever`, or `%APPDATA%\drawever` on Windows. |

## Privacy and safety

- The saved key is readable by your user account only (mode 600). It is sent only to drawever.com.
- Files are read only when you name them, and only pictures and videos are sent: each file is checked by its contents first.
- Results are never written over an existing file unless you pass `--force`, and only picture, video and sound files are written.
- Result links expire. The JSON output shows `expiresAt`.

## Links

- MCP setup: https://www.drawever.com/docs?section=mcp
- API docs: https://www.drawever.com/docs?section=api
- Prices: https://www.drawever.com/pricing
- API keys: https://www.drawever.com/studio/account#api-keys
- Official MCP Registry: `com.drawever/drawever`
- Glama: https://glama.ai/mcp/servers/Drawever/drawever-cli
- mcpservers.org: https://mcpservers.org/servers/drawever/drawever-cli
- mcptry: https://mcptry.com/servers/com.drawever/drawever

MIT License
