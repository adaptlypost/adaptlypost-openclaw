# AdaptlyPost plugin for OpenClaw

Schedule and publish social posts to LinkedIn, X, Instagram, Facebook, TikTok,
YouTube, Pinterest, Threads, Bluesky, Mastodon, Google Business Profile,
Telegram, Tumblr, WordPress, Reddit, Snapchat and Discord, from inside OpenClaw. Fill
posting queues, plan posts you publish by hand, and read and answer the
comments, mentions, direct messages and Google reviews those accounts get.

## Install

```bash
openclaw plugins install clawhub:@adaptlypost/openclaw-plugin
openclaw plugins enable adaptlypost
openclaw gateway restart
```

Create a dedicated, revocable token at
[adaptlypost.com](https://adaptlypost.com) under Settings, then API Tokens. Do
not reuse a token that other tools or people also hold.

```json5
{
  plugins: {
    entries: {
      adaptlypost: {
        enabled: true,
        config: {
          apiToken: "adaptly_...",
          mediaDirs: ["~/Pictures/social"]
        }
      }
    }
  }
}
```

The token decides the account group, so you never pass an account id. Connect
only the accounts the agent actually needs, since the token reaches every
account in the group.

The token also carries a role, chosen when you create it, and never does more
than you can. A Contributor token lets the agent draft and upload but not
schedule, publish or retry; give it an Editor token only when the agent itself
must publish. The plugin reads `GET /me` once per token before it asks you to
approve a scheduled or live post. When the token cannot do what the agent asked,
the prompt says so up front and approving saves the post as a draft instead, for
you to publish in the AdaptlyPost app. In a workspace that requires approval
(`workspace.requiresApproval` in `GET /me`), the plugin sends the post as asked,
from any token, Contributor tokens included: the prompt says AdaptlyPost will
hold it as a draft for an Admin or Editor to approve, and nothing goes out
before then. A recurring post is refused there before the prompt, because
AdaptlyPost refuses it. A retry with a draft-only token is refused
before it reaches you. When AdaptlyPost itself answers `403 permission_denied`,
the agent sees the server's message, the missing permission and the token's
role, and is told to stop rather than retry. When the member who created the
token has since been demoted below the token's role, both roles are named,
because the token holds only that member's permissions.

`mediaDirs` lists the folders the agent may upload local files from. Leave it
out and only URL uploads work. Don't point it at your home folder; the plugin
refuses that, and the filesystem root too.

## Approvals

Four actions put something in public, so each one stops for your approval
before it runs:

- uploading media, since a stored file gets a public URL right away
- scheduling a post, including a recurring one, where the prompt also says how
  it repeats (for example "Repeats weekly on Mon, Fri until 2026-12-31.")
- publishing a post now
- retrying failed platforms, which republishes immediately

Inbox writes that other people see, or that remove something, stop for approval
too: replying to a comment or a mention, sending a direct message, putting or
deleting a Google review reply, and hiding, unhiding or deleting a comment. The
prompt shows the exact text, the platform and account, who wrote the item and a
short quote of it. The plugin reads the comment or conversation first; mentions
and reviews are found among the 100 most recent. When that lookup fails the
prompt names the item by id, and an id that does not exist is refused before
the prompt. A token without `inbox.reply` (Contributor and Viewer), a comment
whose `capabilities` rule the action out, and a Facebook or Instagram
conversation whose 24-hour reply window has closed are refused before the
prompt as well. Liking or unliking a comment, marking items read or done, and
refreshing the inbox need no approval. Marking and refreshing change nothing
outside AdaptlyPost, and a like is small and undone with one call.

Unscheduling a post and pausing, resuming or deleting a recurring post also stop
for approval. The prompt names the series, its schedule, its accounts and its
text. A token whose role cannot change a scheduled series, or cannot unschedule
a scheduled post (Contributor and Viewer), is refused before the prompt.

Editing a live post stops for approval too, since the public sees the change
right away. The prompt shows the platform, the account, a short quote of the
current text or title, and the exact new text, title or tags. A token that
cannot publish (Contributor and Viewer), an unknown entry, and a field missing
from the entry's `editableFields` are refused before the prompt. New text that
does not fit the prompt is refused too: shorten it, or edit the post in the
AdaptlyPost app.

Removing an account and moving one to another workspace stop for approval too.
For a move, the plugin reads the move preview first, and the prompt names the
account, the workspace it leaves, the target workspace, and how many draft and
scheduled posts move whole or are split. An API key can only read its own
workspace, so the target is named by id and the prompt says so. A token without
`accounts.manage`, an unknown account and a target outside the organization are
refused before the prompt. Previewing a move needs no approval.

Team changes that remove someone or something, or let someone in, stop for
approval as well: deleting a workspace, removing a member from the workspace,
removing someone from the organization, sending an invitation and revoking one.
The prompt says what goes: the workspace's name, its post count and that its
posts, recurring posts, RSS feeds, inbox items, API keys and connect links go
with it; the member's name, email and roles, and whether they leave one
workspace or the whole organization; the invitation's email, roles and
workspaces. An API key can only read its own workspace, so another workspace,
or a person who is not in the key's workspace, is named by id and the prompt
says so. A token without the Admin role, the default workspace, the key's own
workspace while it still has connected accounts, the organization owner, a
member id that is not in the workspace and an invitation that is no longer
pending are refused before the prompt. Listing workspaces, members and
invitations and creating a workspace need no approval.

The prompt shows everything that will go public: each file with its full path
or URL, each account by name, the timing, each platform's visibility and title,
and every caption including per-platform overrides. It also lists each first
comment, each thread reply with its image count, Instagram collaborators, tagged accounts, audio and story sharing,
Facebook story sharing and text backgrounds, the Google Business Profile topic, event, offer
and button, the Reddit subreddit or profile, title and flair, whether each Snapchat
account posts a story or a Spotlight and how long a story stays up, the
posting queue, the accounts you post to by hand, first comment images, each platform's own media,
per-platform thumbnails and image shapes, and X links that stay clickable. OpenClaw caps a prompt at
512 characters. When a call doesn't fit, the plugin refuses it instead of
cutting anything, and tells the agent to save a draft or split the call. The
prompt offers "allow once" and "deny", never "always". The plugin ties each approval
to one tool call and a hash of its exact arguments, so a changed or replayed
call is refused. Saving a draft, or checking a post with
`adaptlypost_validate_post`, needs no approval.

When nobody can answer (a cron run, or a channel without approval support),
OpenClaw denies the call. Unattended agents can still save drafts. To get the
prompts in a chat channel, set `approvals.plugin` in your OpenClaw config; see
OpenClaw's plugin permission requests docs.

## What the plugin refuses

- A scheduled or live post to an account whose status is `unauthorized` is
  refused before the prompt, because AdaptlyPost would refuse it with 400. The
  agent is told to have you reconnect the account or leave it out.
- API calls go only to `https://post.adaptlypost.com/post/api/v1`. The base URL
  is fixed in code and redirects are not followed, so the token cannot be sent
  anywhere else.
- Local uploads must resolve, symlinks included, to a file inside `mediaDirs`.
  Hidden files and folders are skipped, and a file must really be a JPEG, PNG,
  WebP, GIF, MP4 or QuickTime file, or a PDF, PPT, PPTX, DOC or DOCX document, or an SRT or VTT caption file. The plugin checks its first bytes, not just the
  name. The size limit is 50 MB per image, 1 GB per video and 10 MB per caption file.
- URL uploads must be `https://` on port 443 without credentials. The plugin
  checks the addresses each connection actually uses, including after each of
  up to three redirects, against the loopback, private, link-local, CGNAT,
  multicast and reserved ranges, so DNS rebinding cannot slip past it. Downloads stop at
  250 MB or two minutes.

## Tools

| tool | what it does |
|---|---|
| `adaptlypost_accounts` | List connected accounts and their connection ids, with `status` (`active` or `unauthorized`). Call this first. |
| `adaptlypost_check_account` | Ask Facebook right now whether a page's token still works and return its fresh status. Use after the user reconnects a page. |
| `adaptlypost_remove_account` | Disconnect an account from the workspace, unauthorized ones included. Admin keys only. Needs approval. |
| `adaptlypost_preview_account_move` | Check whether an account can move to another workspace of the organization and count the posts that would move or split. Changes nothing. |
| `adaptlypost_move_account` | Move an account, with its analytics, inbox, drafts and scheduled posts, to another workspace. Admin keys of an organization owner or admin only. Needs approval. |
| `adaptlypost_search_instagram_audio` | Search Instagram music and original sounds, or list trending audio, for a Reel. |
| `adaptlypost_list_pinterest_boards` | List the boards a Pinterest account can pin to, secret boards included. |
| `adaptlypost_list_reddit_subreddits` | List the subreddits a Reddit account can post to, with the media each allows and its flairs, to pass as `redditConfigs[].subreddit` and `flairId`. |
| `adaptlypost_list_youtube_playlists` | List the playlists of a YouTube channel, private and unlisted ones included, to pass an `id` as `youtubeConfigs[].playlistId`. |
| `adaptlypost_list_labels` | List the labels of the workspace, sorted by name, to pass their ids as `labelIds`. |
| `adaptlypost_create_label` | Create a label with a name and a hex color. Labels never reach a platform, so it needs no approval. |
| `adaptlypost_list_wordpress_categories` | List the categories of a WordPress site, to pass their ids as `wordpressConfigs[].categoryIds`. |
| `adaptlypost_resolve_linkedin_organization` | Look up a LinkedIn company page by its URL or vanity name and return the `mention` to paste into a LinkedIn post. |
| `adaptlypost_search_linkedin_followers` | Search the people who follow a LinkedIn company page, by name or profile URL, and return the `mention` to paste into a LinkedIn post from that page. |
| `adaptlypost_upload_media` | Upload files from `mediaDirs` or public URLs, returns public media URLs. Needs approval. |
| `adaptlypost_create_post` | Draft, schedule, or publish one post across any set of accounts. `mode` is required; SCHEDULE and PUBLISH_NOW need approval. |
| `adaptlypost_validate_post` | Check a post without creating it. Takes the same parameters as `adaptlypost_create_post` and returns each account's status, the issues to fix and what only the platform can decide. Needs no approval. |
| `adaptlypost_list_posts` | List posts, including scheduled and draft, filtered by status, platform, label or date. |
| `adaptlypost_post_results` | Read the per-platform result for one post. |
| `adaptlypost_mark_manual_post_posted` | Mark an `AWAITING_MANUAL` entry as posted once you published it by hand, with its link. |
| `adaptlypost_edit_published_post` | Change the text of a live post on the platform, plus the title on YouTube and Pinterest and the tags on YouTube. Only fields in the entry's `editableFields`. Needs approval. |
| `adaptlypost_list_posting_queues` | List the posting queues with their weekly times and next slots, to pass an `id` as `queueId`. |
| `adaptlypost_set_post_labels` | Replace the labels of one post in any status, published ones included. Labels never reach a platform, so it needs no approval. |
| `adaptlypost_retry_failed` | Retry only the platforms that failed. Needs approval. |
| `adaptlypost_unschedule_post` | Take a scheduled post off the calendar and keep it as an undated draft. Needs approval. |
| `adaptlypost_list_recurring_posts` | List recurring posts, filtered by `ACTIVE`, `PAUSED` or `ENDED`. |
| `adaptlypost_get_recurring_post` | Read one recurring post, including why it paused. |
| `adaptlypost_pause_recurring_post` | Stop a series and delete its upcoming scheduled post. Needs approval. |
| `adaptlypost_resume_recurring_post` | Restart a paused series from the next date after now. Needs approval. |
| `adaptlypost_delete_recurring_post` | Delete a series for good. Published posts stay. Needs approval. |
| `adaptlypost_analytics_overview` | Views, likes, comments, shares, followers and engagement for a date window, against the previous window. |
| `adaptlypost_post_analytics` | Per-post metrics, sortable by any metric; top posts and "how did this post do". |

Inbox tools:

| tool | what it does |
|---|---|
| `adaptlypost_inbox_summary` | Unread counts per channel, and per account whether comments, mentions, messages and reviews are available or need a reconnect. Start here. |
| `adaptlypost_refresh_inbox` | Queue an inbox sync now instead of waiting for the next 10-minute run. |
| `adaptlypost_list_inbox_comments` | List comments on the workspace's posts, filtered by account, platform, status, date, text or post. |
| `adaptlypost_get_inbox_comment` | Read one comment with its parent and replies. |
| `adaptlypost_reply_inbox_comment` | Reply publicly to a comment. Needs approval. |
| `adaptlypost_hide_inbox_comment` | Hide a comment on the platform. Needs approval. |
| `adaptlypost_unhide_inbox_comment` | Make a hidden comment visible again. Needs approval. |
| `adaptlypost_like_inbox_comment` | Like a comment on Facebook, Bluesky, Mastodon or LinkedIn. |
| `adaptlypost_unlike_inbox_comment` | Take a like back. |
| `adaptlypost_delete_inbox_comment` | Delete a comment on the platform. Needs approval. |
| `adaptlypost_update_inbox_comments_status` | Mark comments unread, read or done in AdaptlyPost. |
| `adaptlypost_list_inbox_mentions` | List posts that mention the accounts. |
| `adaptlypost_reply_inbox_mention` | Reply publicly to a mention. Needs approval. |
| `adaptlypost_update_inbox_mentions_status` | Mark mentions unread, read or done. |
| `adaptlypost_list_inbox_conversations` | List direct-message conversations. |
| `adaptlypost_get_inbox_conversation` | Read one conversation with its messages. |
| `adaptlypost_send_inbox_message` | Send a direct message. Needs approval. |
| `adaptlypost_update_inbox_conversations_status` | Mark conversations unread, read or done. |
| `adaptlypost_list_inbox_reviews` | List Google Business Profile reviews, filtered by rating or whether they have a reply. |
| `adaptlypost_reply_inbox_review` | Put or replace the business's reply to a review. Needs approval. |
| `adaptlypost_delete_inbox_review_reply` | Delete the business's reply to a review. Needs approval. |
| `adaptlypost_update_inbox_reviews_status` | Mark reviews unread, read or done. |

Team tools:

| tool | what it does |
|---|---|
| `adaptlypost_list_workspaces` | The key's workspace with its organization, role and permissions. |
| `adaptlypost_create_workspace` | Create a workspace in the organization, optionally with a cap on connected accounts. Admin keys only. |
| `adaptlypost_delete_workspace` | Delete a workspace with everything it holds. Admin keys only. Needs approval. |
| `adaptlypost_list_members` | List the workspace's members with their workspace and organization roles. |
| `adaptlypost_remove_member` | Remove a member from the workspace and revoke their keys and connect links there. Admin keys only. Needs approval. |
| `adaptlypost_remove_organization_member` | Remove someone from the organization and every workspace in it. Admin keys only. Needs approval. |
| `adaptlypost_list_invitations` | List the invitations that include the workspace. Admin keys only. |
| `adaptlypost_send_invitation` | Email an invitation to the organization with a role per workspace. Admin keys only. Needs approval. |
| `adaptlypost_revoke_invitation` | Revoke a pending invitation. Admin keys only. Needs approval. |

Creating or deleting a workspace and removing someone from the organization
also need the key's creator to be an organization owner or admin.

Sixty-one tools, fewer than the MCP server exposes. Post editing, deletion,
draft publishing, bulk scheduling and the finer analytics cuts (timeseries,
per-platform breakdown, sync control) stay out. Those live in the
[MCP server](https://github.com/TarasShyn/adaptlypost-mcp) and the REST API.

## Things worth knowing

Connection ids are per platform and go in the matching array, so a LinkedIn id
belongs in `linkedinConnectionIds`. Facebook is the exception: pages have no
username, so they carry a `pageId` and go in `pageIds`.

TikTok needs `privacyLevel` in `tiktokConfigs` and has no default; the post is
rejected outright without it. For Pinterest, pass the board the user named as
`boardName` in `pinterestConfigs`; AdaptlyPost finds it among that account's
boards and answers 400 when no board or several boards have that name. Or find
a board with `adaptlypost_list_pinterest_boards` and pass its `id` as
`boardId`. Send one or the other, not both. A board belongs to one Pinterest
account. With neither, the pin goes to a public board named "AdaptlyPost",
created on the account the first time it is needed, and the approval prompt
says so. To pin into a section of that board, pass `boardSectionName` (the
section's name, looked up the same way) or `boardSectionId`. No tool lists
sections, so ask the user for the name. Leave both out to pin to the board
itself.

To add a YouTube video to a playlist, list the channel's playlists with
`adaptlypost_list_youtube_playlists` and pass the chosen `id` as
`youtubeConfigs[].playlistId`. A playlist belongs to one channel.

To file a post under labels, for example one label per brand, list them with
`adaptlypost_list_labels` and pass up to 10 ids as `labelIds` on
`adaptlypost_create_post`. Each post reads its labels back as `labels`, and
`adaptlypost_list_posts` takes `labelIds` to list the posts carrying any of
them. To change the labels of a post that already exists, in any status,
use `adaptlypost_set_post_labels`. When no label has the name you want,
`adaptlypost_create_label` creates one from a name (up to 40 characters,
unique in the workspace) and a hex color; a workspace holds up to 100.
Renaming and deleting labels stay in the AdaptlyPost app. Labels stay inside
AdaptlyPost and never reach a platform.

Google Business Profile locations go in `googleBusinessConnectionIds`. A post
there is text, or text with one JPEG or PNG image up to 5 MB, up to 1500
characters. Without a `googleBusinessConfigs` entry it goes out as a plain
update; set `topicType` to `EVENT` or `OFFER` for an event or offer, and
`callToActionType` for a button.

Telegram channels and groups go in `telegramConnectionIds`. A post there is
text up to 4096 characters, up to 10 JPEG, PNG or WebP images of 10 MB each, or
one MP4 or MOV video up to 50 MB. A caption over 1024 characters goes out as
its own message after the media, and a video takes an image or a frame as its
thumbnail through `platformThumbnails`. A Telegram chat is connected in the AdaptlyPost app, on
the Connectors page, not through the plugin.

Reddit accounts go in `redditConnectionIds`, and each one needs a
`redditConfigs` entry with a `title` of up to 300 characters and a `subreddit`
(no `r/`); the post text becomes the body. To post on the account's own profile,
send `target: "PROFILE"` with a `title` and no `subreddit`, never `u_<username>`
as a subreddit. Whether a profile takes images or video depends on that profile.
For a subreddit post, list the subreddits with
`adaptlypost_list_reddit_subreddits` and ask which one to post in unless the
user named it. When the subreddit has `isFlairRequired: true`, pass one of its
flair ids as `flairId`, or Reddit refuses the post. `link` and `nsfw` are
optional. Reddit takes text up to 30000 characters, up to 10 images or one
video, and has no first comments, threads or analytics.

Snapchat accounts go in `snapchatConnectionIds`, and posts go to each account's
Public Profile. One post can go to several Snapchat accounts. A post there is
exactly one JPEG or PNG image up to 100 MB, or one MP4 video up to 400 MB and 5
seconds to 5 minutes long. Without a `snapchatConfigs` entry the account posts
a Public Story that stays up for one day. `storyDuration` keeps a story up for
`TWO_DAYS`, `THREE_DAYS` or `ONE_WEEK`. A story carries no text, so Snapchat
drops the caption. `postType: SPOTLIGHT` posts a video to Spotlight instead,
with the text, up to 160 characters, as its description, and Snapchat reviews
it before it goes live. A Spotlight on a post without a video fails with 400
`SNAPCHAT_SPOTLIGHT_VIDEO_REQUIRED`; switch that account to `STORY` or attach a
video. Snapchat has no first comments, threads, link cards or analytics.

Discord channels go in `discordConnectionIds`, and one post can go to several.
A post there is text up to 2000 characters, up to 10 files of 20 MB each, or
both, and images and videos can mix in one message. Discord Markdown works.
`<@&ROLE_ID>` and `<@USER_ID>` mentions notify people; `@everyone` and `@here`
notify nobody. In a forum channel each post opens its own thread, titled with
the first line of the text. A forum channel that requires a tag refuses the
post, so turn off required tags in the channel's settings. Discord has no
config, first comments, threads of replies or analytics. Connect the server and
pick its channels in the AdaptlyPost app or through a connect link.

A posting queue is a set of weekly posting times the user sets up in the
AdaptlyPost app. To add a post to one, find its id with
`adaptlypost_list_posting_queues` and pass it as `queueId` with mode SCHEDULE
and no `scheduledAt`: the post takes the queue's next free time for its
accounts. `queuePosition: FIRST` puts it at the front and moves the queued
posts one time later each. A recurring post or a draft does not go into a
queue. The approval prompt names the queue.

A manual channel (platform `MANUAL` in `adaptlypost_accounts`, such as a
Substack) is a place you post to by hand. Put its id in `manualChannelIds`
with `MANUAL` in `platforms`, or list connected accounts you want to post to
yourself in `publishManuallyAccountIds`. AdaptlyPost publishes nothing for
those: at the post time they turn `AWAITING_MANUAL`, you get a reminder, and
the `post.manual_due` webhook fires. Once you have posted it, the agent calls
`adaptlypost_mark_manual_post_posted` with the `platformId` from
`adaptlypost_post_results` and the live link.

A live post's text can change after it is published, on the platform itself.
Each entry of `adaptlypost_post_results` and of a post's `platforms` carries
`editableFields`, which says what can change right now: `TEXT`, `TITLE`
(YouTube and Pinterest) and `TAGS` (YouTube). It is empty until AdaptlyPost
published the entry. YouTube, Facebook Pages (text and link posts only),
LinkedIn, Google Business Profile, Mastodon, Telegram, Discord and Pinterest can be
edited; Instagram, Threads, TikTok, Snapchat, X, Bluesky, Reddit, Tumblr,
WordPress and manual channels cannot. The platform is asked first, so a refusal
leaves the stored post unchanged. Media never changes, and a YouTube edit
spends 51 units of the channel's API quota.

Tumblr blogs go in `tumblrConnectionIds`, and `tumblrConfigs` adds tags, a
title and a source link. WordPress sites go in `wordpressConnectionIds`: the
text becomes the body of a published blog post, the first image is the
featured image, and `wordpressConfigs` sets the title, excerpt, categories and
tags. Find category ids with `adaptlypost_list_wordpress_categories`. Both are
connected in the AdaptlyPost app.

`firstComments` adds a comment from the same account within about a minute of
the post going out (about two minutes on YouTube) on LinkedIn, YouTube,
Facebook and Instagram, or a reply on X, Threads, Bluesky and Mastodon. A
failed comment never fails the post. An entry's optional `delayMinutes` (0 to
10080, 7 days) posts the comment within about a minute of that many minutes
after the platform publishes; omitted or 0 means no delay. Once
the post is published the delay cannot be changed, and deleting the post
cancels a comment that has not gone out yet. `mediaUrls` attaches images from
`adaptlypost_upload_media`: up to 4 on X, Threads, Bluesky and Mastodon, 1 on
Facebook and LinkedIn; Instagram and YouTube comments take text only. A Threads
account connected before 2026-11-28 needs one reconnect before its first
comments and thread replies go out. The approval prompt shows the delay and
the images when they are set.

`linkedinConfigs[].reshareOf` reshares a LinkedIn post from the account, and
`twitterConfigs[].quoteOf` quotes one of the X account's own posts, each with
the post text as the commentary. The approval prompt names the post being
reshared or quoted.

`facebookConfigs[].link` and `linkedinConfigs[].link` turn a text post with no
media into a link card for that URL, with the caption posted as-is. The
approval prompt shows the link.

`twitterConfigs[].aiGenerated` sets `made_with_ai` on the X post so X labels
it, `threadsConfigs[].aiGenerated` adds Threads' "AI info" label (thread
replies do not carry it), and `pinterestConfigs[].aiGenerated` adds Pinterest's
"AI modified" label. `pinterestConfigs[].aiGeneratedPerson` also discloses that
the Pin shows a person generated with AI. Each `threadsConfigs` entry's `connectionId` must match one
in `threadsConnectionIds`. The approval prompt shows each label.

`threadsConfigs[].topicTag` sets the topic of a Threads post, sent to Threads
as `topic_tag`. Unlike a hashtag in the text, the word stays out of the post
text. It takes 1 to 50 characters with no periods or ampersands, one topic per
post, and thread replies do not carry it. The approval prompt shows it.

To mention a LinkedIn company page, call
`adaptlypost_resolve_linkedin_organization` with the page URL
(`https://www.linkedin.com/company/acme/`) or its vanity name and paste the
`mention` it returns into the LinkedIn text as is. LinkedIn matches the exact
vanity name only, so ask the user for the page URL when you don't know it. When
the post also goes to other platforms, put the mention in `platformTexts` for
`LINKEDIN`, since other platforms show the syntax as raw text.

A post from a LinkedIn company page can also mention a person. Call
`adaptlypost_search_linkedin_followers` with the page's account id and part of
the person's name, or their profile URL
(`https://www.linkedin.com/in/<handle>/`), and paste the `mention` it returns,
such as `@[Bry Bernabe](urn:li:person:aBc_12-xY)`. A name search finds only
people who follow the page. A profile URL finds anyone but returns no name, so
write `@[Full Name](urn:li:person:<id>)` with the full name exactly as their
profile shows it. A page connected before follower search existed fails with
`linkedin_follower_mentions_reconnect_required` until the user reconnects it
once.

`threadReplies` turns the post into a thread on X, Threads, Bluesky or
Mastodon: the post opens it, and each text goes out from the same account as a
reply to the one before, up to 25 replies per platform. `mediaUrls` runs
parallel to `texts` and gives each reply up to 4 images from
`adaptlypost_upload_media`, `[]` for a reply without any. A reply with images
may have no text. Each reply is held to the platform's limit: 280 characters
on X (more on X Premium), 500 on Threads, 300 on Bluesky and 500 on Mastodon,
and never more than 25000. A platform takes a thread or a first comment, not both. Replies start about 10
seconds after the post goes out, and a failed thread never fails the post.

To add music to an Instagram Reel, find an `audioId` with
`adaptlypost_search_instagram_audio` and pass it in `instagramConfigs[].audio`.
It works for Instagram accounts connected through Facebook, which
`adaptlypost_accounts` marks with `supportsInstagramAudio: true`.

`instagramConfigs[].userTags` tags up to 20 public Instagram accounts in one
image or one video, feed or story. Each tag is a `username` with `x` and `y`
from 0 to 1, measured from the top-left corner. A feed image needs both on
every tag, a story takes them optionally, and a video ignores them. A carousel
or several stories with tags is refused.

`recurrence` on `adaptlypost_create_post` repeats a post daily, weekly,
monthly or yearly. It needs mode SCHEDULE, since the first post sets the time of day, and
it cannot include TikTok. X and LinkedIn reject repeated identical text, so put
spintax such as `{Hi|Hello}` in the caption. Editing a series or skipping one
date happens in the AdaptlyPost app.

`platformMedia` gives one platform its own media when the post media does not
fit it, such as a shorter cut of a video too long for TikTok, or 4 images for X
from a bigger carousel. Each entry names the platform and its `mediaUrls` from
`adaptlypost_upload_media`, with optional `mediaAltTexts` in the same order.
The entry must match `contentType`, and is checked against that platform's
limits only. Other platforms keep the post `mediaUrls`. An overridden platform
skips the post thumbnail, so give it its own through `platformThumbnails`. The
approval prompt lists each platform's own files.

Media has to reach storage before the post references it. `adaptlypost_upload_media`
does the presign and the PUT together, so a post that names an unstored file
fails with "Media file(s) not found in storage".

`adaptlypost_validate_post` takes the same parameters as
`adaptlypost_create_post` and creates nothing. It runs every check the create
call runs, plus the ones that usually fail only at publish time: TikTok creator
limits, the YouTube upload quota, expired Instagram and Threads tokens, Pinterest
boards and X credits. Each account comes back `READY`, `WARNING` or `BLOCKED`
with the issues to fix. A post the create call refuses for its content answers
400 `post_validation_failed`, and the plugin passes on every issue in the error.

Every platform publishes on its own. Read `adaptlypost_post_results` per
platform rather than treating a post as one pass or fail. A platform
restriction is that platform's decision about the account, and retrying will
not clear it. A dead token or rejected media will.

Analytics cover Facebook, Instagram, Threads, TikTok, Pinterest, Bluesky,
YouTube, X, LinkedIn and Google Business Profile. Google Business Profile
reports how often the location was seen, with no numbers per post. Mastodon,
Telegram, Tumblr, WordPress, Reddit, Snapchat and Discord have no analytics, so they come back empty. Connecting an account
imports its posts from the last 180 days, and analytics are kept from then on
while it stays connected. A `null` metric means
the platform does not report it, which is not the same as zero. LinkedIn
personal profiles and Google Business Profile locations, listed in
`accountActivityConnectionIds`, count their account-wide activity per day
instead of the posts published in the window, and have no per-post rows.

The inbox collects comments (Facebook, Instagram, Threads, YouTube, Bluesky,
Mastodon, LinkedIn), mentions (Facebook, Instagram, Threads, Bluesky,
Mastodon), direct messages (Facebook, Instagram, Bluesky, Mastodon) and Google
Business Profile reviews. TikTok and X have no inbox. Each connection syncs
about every 10 minutes. Reading needs any role; answering, hiding, deleting,
liking and marking need an Editor or Admin token and an active plan. A channel
marked `RECONNECT_REQUIRED`, or a write refused with `inbox_reconnect_required`,
means the account has to be reconnected in AdaptlyPost; some Messenger,
Instagram message and Threads mention permissions are still in platform review.
Facebook and Instagram take a direct message only within 24 hours of the
person's last one.

The API allows 600 requests per minute per token. A 429 comes back with
`Retry-After` and the plugin surfaces it rather than hammering.

## Notes for anyone building an OpenClaw plugin

`openclaw.compat.pluginApi` in `package.json` is a semver **range matched against
the host version**, and the host version is the OpenClaw release, `2026.8.1`. The
`"1.0.0"` that appears in published examples can never match it, and the install
fails with `requires plugin API 1.0.0, but this OpenClaw runtime exposes
2026.8.1`. Use `">=2026.8.0"`.

Two more, both caught by typechecking against OpenClaw's own `.d.ts` rather than
the docs:

1. `registerTool` takes a SINGLE object. Its `parameters` field is a **TypeBox**
   schema, not JSON Schema, and the real fields are `name`, `label`,
   `description`, `parameters` and `execute`.
2. `definePluginEntry` requires `id`, `name` and `description` alongside
   `register`.

A manifest `id` that differs from the npm package name is fine. The installer
warns and uses the manifest id as the config key, which is why the config block
above says `adaptlypost` and not `@adaptlypost/openclaw-plugin`.

## Develop

```bash
npm install
npm run build
openclaw plugins install --link . --force --accept-capabilities
openclaw plugins inspect adaptlypost --runtime --json
```

Needs Node `>=22.22.3 <23 || >=24.15.0 <25 || >=25.9.0`. `npm install` runs
OpenClaw's version guard on postinstall and stops outside that range.

MIT licensed. Source: [adaptlypost/adaptlypost-openclaw](https://github.com/adaptlypost/adaptlypost-openclaw)
