# Social Post Studio

A local-first dashboard for generating, editing, approving, and publishing social posts about AI, tech, Web3, dev tools, and building projects.

Social Post Studio keeps you in control: drafts are saved locally, live posting is opt-in, and dry run is enabled by default in the UI.

## Features

- AI-assisted post generation with optional images
- Local dashboard for the full workflow
- Draft editing, alt text editing, approval, dry run, and publish controls
- Multi-channel drafts for X, Bluesky, Mastodon, Telegram, Discord, LinkedIn, Threads, Instagram, Facebook, YouTube Community, Reddit, and TikTok
- Live publishing for X, Bluesky, Mastodon, Telegram, and Discord
- Manual export/copy flow for approval-heavy or creator-native platforms
- Daily automation loop with start/stop controls
- Credentials stored in `.env`, never in the repo

## Supported Channels

| Channel | Status | Credentials |
| --- | --- | --- |
| X | Live posting | API key, API secret, access token, access secret |
| Bluesky | Live posting | Handle and app password |
| Mastodon | Live posting | Instance URL and access token |
| Telegram | Live posting | Bot token and chat/channel ID |
| Discord | Live posting | Channel webhook URL |
| LinkedIn | Manual export | No API credentials required |
| Threads | Manual export | No API credentials required |
| Instagram | Manual export | No API credentials required |
| Facebook | Manual export | No API credentials required |
| YouTube Community | Manual export | No API credentials required |
| Reddit | Manual export | No API credentials required |
| TikTok | Manual export | No API credentials required |

## Quick Start

```bash
npm install
npm run ui
```

Open:

```text
http://localhost:8787
```

Use the dashboard Settings panel to add your OpenAI key and any social credentials you want to use.

## Safe Defaults

The project starts in a safe mode:

```env
REQUIRE_APPROVAL=true
AUTO_POST=false
```

In the dashboard, keep **Dry run** checked until the post copy and credentials are working exactly how you want.

## Environment

Copy the template if you want to edit settings manually:

```bash
cp .env.example .env
```

Core settings:

```env
OPENAI_API_KEY=
TARGET_CHANNELS=x,bluesky,mastodon,telegram,discord,linkedin,threads,instagram,facebook,youtube,reddit,tiktok
POSTS_PER_DAY=10
START_HOUR=8
END_HOUR=22
REQUIRE_APPROVAL=true
AUTO_POST=false
```

X:

```env
X_APP_KEY=
X_APP_SECRET=
X_ACCESS_TOKEN=
X_ACCESS_SECRET=
```

Bluesky:

```env
BLUESKY_HANDLE=
BLUESKY_APP_PASSWORD=
BLUESKY_SERVICE=https://bsky.social
```

Mastodon:

```env
MASTODON_INSTANCE_URL=
MASTODON_ACCESS_TOKEN=
MASTODON_VISIBILITY=public
```

Telegram:

```env
TELEGRAM_BOT_TOKEN=
TELEGRAM_CHAT_ID=
```

Discord:

```env
DISCORD_WEBHOOK_URL=
```

## Dashboard Workflow

1. Add credentials in Settings.
2. Generate drafts.
3. Edit the base post and platform-specific versions.
4. Approve drafts.
5. Publish with Dry run on.
6. Turn Dry run off only when ready.

## CLI

The UI is the main experience, but the CLI is still useful:

```bash
npm run generate -- --count 10
npm run approve -- --all --platform all
npm run post -- --platform bluesky --limit 3 --dry-run
npm run post -- --platform telegram --limit 1 --dry-run
npm run post -- --platform discord --limit 1 --dry-run
npm run once -- --platform mastodon
npm run auto -- --platform x
npm run status
```

## Project Structure

```text
public/        Dashboard UI
src/index.js   Content generation and publishing CLI
src/server.js  Local dashboard API/server
data/          Local drafts and generated media, ignored by git
```

## Notes

- X API and OpenAI API usage may cost money.
- Bluesky posting uses an app password, not your main password.
- Mastodon tokens are created from your instance account settings.
- Telegram uses a bot token and a target chat/channel ID.
- Discord uses a channel webhook URL.
- LinkedIn, Threads, Instagram, Facebook, YouTube, Reddit, and TikTok are manual/export-only because their publishing APIs usually require platform review, special permissions, creator tooling, or a more specific per-account setup.
- Generated media should be reviewed before publishing.

## References

- X create post: https://docs.x.com/x-api/posts/create-post
- X media upload: https://docs.x.com/x-api/media/upload-media
- Bluesky create post: https://docs.bsky.app/docs/tutorials/creating-a-post
- Mastodon status API: https://docs.joinmastodon.org/methods/statuses/
- Mastodon media API: https://docs.joinmastodon.org/methods/media/
- Telegram Bot API: https://core.telegram.org/bots/api
- Discord webhooks: https://docs.discord.com/developers/resources/webhook

## License

MIT
