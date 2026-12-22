import { Type } from "@sinclair/typebox";
import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { jsonResult } from "openclaw/plugin-sdk/tool-results";
import {
  callApi,
  readConfig,
  uploadLocalFile,
  uploadRemoteUrl,
  type PluginConfig,
} from "./api.js";
import {
  APPROVAL_TIMEOUT_MS,
  ApprovalLedger,
  buildPostBody,
  CREATE_POST_TOOL,
  DELETE_INBOX_COMMENT_TOOL,
  DELETE_INBOX_REVIEW_REPLY_TOOL,
  DELETE_RECURRING_TOOL,
  DELETE_WORKSPACE_TOOL,
  describeApproval,
  EDIT_PUBLISHED_POST_TOOL,
  GATED_TOOLS,
  HIDE_INBOX_COMMENT_TOOL,
  MOVE_ACCOUNT_TOOL,
  PAUSE_RECURRING_TOOL,
  REMOVE_ACCOUNT_TOOL,
  REMOVE_MEMBER_TOOL,
  REMOVE_ORGANIZATION_MEMBER_TOOL,
  REPLY_INBOX_COMMENT_TOOL,
  REPLY_INBOX_MENTION_TOOL,
  REPLY_INBOX_REVIEW_TOOL,
  RESUME_RECURRING_TOOL,
  RETRY_TOOL,
  REVOKE_INVITATION_TOOL,
  SEND_INBOX_MESSAGE_TOOL,
  SEND_INVITATION_TOOL,
  UNHIDE_INBOX_COMMENT_TOOL,
  UNSCHEDULE_TOOL,
  UPLOAD_TOOL,
} from "./approvals.js";

const POSTABLE_PLATFORMS = [
  Type.Literal("LINKEDIN"),
  Type.Literal("YOUTUBE"),
  Type.Literal("INSTAGRAM"),
  Type.Literal("FACEBOOK"),
  Type.Literal("TIKTOK"),
  Type.Literal("PINTEREST"),
  Type.Literal("THREADS"),
  Type.Literal("BLUESKY"),
  Type.Literal("TWITTER"),
  Type.Literal("MASTODON"),
  Type.Literal("GOOGLE_BUSINESS"),
  Type.Literal("TELEGRAM"),
  Type.Literal("TUMBLR"),
  Type.Literal("WORDPRESS"),
  Type.Literal("REDDIT"),
  Type.Literal("SNAPCHAT"),
  Type.Literal("DISCORD"),
  Type.Literal("MANUAL"),
];

const Platform = Type.Union(POSTABLE_PLATFORMS, {
  description:
    "AdaptlyPost platform identifier. GOOGLE_BUSINESS is Google Business Profile; TELEGRAM is a Telegram channel or group; TUMBLR is a Tumblr blog; WORDPRESS is a self-hosted WordPress site; REDDIT is a Reddit account that posts to subreddits or its own profile; SNAPCHAT is a Snapchat Public Profile that posts a Public Story or a Spotlight; DISCORD is one channel of a Discord server; MANUAL is a manual channel the user posts to by hand, where AdaptlyPost publishes nothing.",
});

const PostStatus = Type.Union([
  Type.Literal("DRAFT"),
  Type.Literal("SCHEDULED"),
  Type.Literal("PENDING"),
  Type.Literal("PUBLISHING"),
  Type.Literal("AWAITING_MANUAL"),
  Type.Literal("COMPLETED"),
  Type.Literal("PARTIAL_FAILURE"),
  Type.Literal("FAILED"),
]);

const RecurringPostStatus = Type.Union([Type.Literal("ACTIVE"), Type.Literal("PAUSED"), Type.Literal("ENDED")]);

const Weekday = Type.Union([
  Type.Literal("MONDAY"),
  Type.Literal("TUESDAY"),
  Type.Literal("WEDNESDAY"),
  Type.Literal("THURSDAY"),
  Type.Literal("FRIDAY"),
  Type.Literal("SATURDAY"),
  Type.Literal("SUNDAY"),
]);

const Recurrence = Type.Object(
  {
    frequency: Type.Union(
      [Type.Literal("DAILY"), Type.Literal("WEEKLY"), Type.Literal("MONTHLY"), Type.Literal("YEARLY")],
      {
        description:
          "How often the post repeats. YEARLY posts on the same date every year; a series started on February 29 posts on February 28 in other years.",
      },
    ),
    interval: Type.Optional(
      Type.Integer({ minimum: 1, maximum: 30, description: "Repeat every N days, weeks, months or years. Defaults to 1." }),
    ),
    weekdays: Type.Optional(
      Type.Array(Weekday, {
        description: "WEEKLY only: the weekdays it goes out on. The weekday of scheduledAt is always included.",
      }),
    ),
    endsOn: Type.Optional(
      Type.String({
        description:
          "Last day a post may go out on, YYYY-MM-DD, inclusive. On or after the day of the first post. Not with maxOccurrences.",
      }),
    ),
    maxOccurrences: Type.Optional(
      Type.Integer({
        minimum: 2,
        maximum: 365,
        description: "Total number of posts the series publishes. Not with endsOn; omit both to repeat until paused or deleted.",
      }),
    ),
  },
  {
    description:
      "Repeat the post. Needs mode SCHEDULE: scheduledAt is the first post and sets the time of day in timezone. Not for drafts or TikTok. X and LinkedIn reject repeated identical text, so put spintax such as {Hi|Hello} in the text.",
  },
);

const RecurringPostId = Type.String({
  description: "Recurring post id, from adaptlypost_list_recurring_posts or the recurringPostId of adaptlypost_create_post.",
});

const AnalyticsSortMetric = Type.Union([
  Type.Literal("VIEWS"),
  Type.Literal("LIKES"),
  Type.Literal("COMMENTS"),
  Type.Literal("SHARES"),
  Type.Literal("SAVES"),
  Type.Literal("CLICKS"),
  Type.Literal("OUTBOUND_CLICKS"),
  Type.Literal("IMPRESSIONS"),
  Type.Literal("ENGAGEMENT_RATE"),
  Type.Literal("PUBLISHED_AT"),
]);

const AnalyticsRangeFields = {
  from: Type.String({
    description:
      "Start of the reporting window, ISO 8601 (e.g. 2026-08-01). Metrics cover posts published between from and to; the comparison window is the same length just before from.",
  }),
  to: Type.String({ description: "End of the reporting window, ISO 8601. Not earlier than from." }),
  platforms: Type.Optional(
    Type.Array(Platform, {
      description:
        "Restrict to these platforms; omit for every platform with analytics. MASTODON, TELEGRAM, TUMBLR, WORDPRESS, REDDIT, SNAPCHAT, DISCORD and MANUAL have none and are ignored.",
    }),
  ),
  connectionIds: Type.Optional(
    Type.Array(Type.String(), {
      description: "Restrict to these accounts, by the id from adaptlypost_accounts; omit for every account.",
    }),
  ),
};

const ConnectionIdFields = {
  linkedinConnectionIds: Type.Optional(Type.Array(Type.String(), { description: "LinkedIn connection ids." })),
  twitterConnectionIds: Type.Optional(Type.Array(Type.String(), { description: "X (Twitter) connection ids." })),
  instagramConnectionIds: Type.Optional(Type.Array(Type.String(), { description: "Instagram connection ids." })),
  youtubeConnectionIds: Type.Optional(Type.Array(Type.String(), { description: "YouTube channel connection ids." })),
  tiktokConnectionIds: Type.Optional(Type.Array(Type.String(), { description: "TikTok connection ids." })),
  threadsConnectionIds: Type.Optional(Type.Array(Type.String(), { description: "Threads connection ids." })),
  blueskyConnectionIds: Type.Optional(Type.Array(Type.String(), { description: "Bluesky connection ids." })),
  mastodonConnectionIds: Type.Optional(Type.Array(Type.String(), { description: "Mastodon connection ids." })),
  pinterestConnectionIds: Type.Optional(Type.Array(Type.String(), { description: "Pinterest connection ids." })),
  googleBusinessConnectionIds: Type.Optional(
    Type.Array(Type.String(), {
      description:
        "Google Business Profile location ids from adaptlypost_accounts (platform GOOGLE_BUSINESS, displayName is the location title). A location without a googleBusinessConfigs entry posts a STANDARD update.",
    }),
  ),
  telegramConnectionIds: Type.Optional(
    Type.Array(Type.String(), {
      description:
        "Telegram channel and group ids from adaptlypost_accounts (platform TELEGRAM, displayName is the chat title). Text up to 4096 characters, up to 10 images (JPEG, PNG or WebP, 10 MB each) or one MP4 or MOV video up to 50 MB. A caption over 1024 characters goes out as its own message after the media.",
    }),
  ),
  tumblrConnectionIds: Type.Optional(
    Type.Array(Type.String(), {
      description:
        "Tumblr blog ids from adaptlypost_accounts (platform TUMBLR). Text up to 32768 characters, up to 30 JPEG, PNG or GIF images (10 MB each) or one MP4 video up to 500 MB and 10 minutes. tumblrConfigs adds tags, a title and a source link.",
    }),
  ),
  wordpressConnectionIds: Type.Optional(
    Type.Array(Type.String(), {
      description:
        "WordPress site ids from adaptlypost_accounts (platform WORDPRESS). The text becomes the body of a published blog post, up to 100,000 characters: blank lines start new paragraphs and bare links become clickable. Up to 20 JPEG, PNG, WebP or GIF images (20 MB each) or one MP4 or MOV video up to 500 MB; the first image is the featured image and the other images or the video follow the text. A site without a wordpressConfigs entry uses the first line of the text as the title.",
    }),
  ),
  redditConnectionIds: Type.Optional(
    Type.Array(Type.String(), {
      description:
        "Reddit account ids from adaptlypost_accounts (platform REDDIT). Each one needs a redditConfigs entry with a title, and a subreddit unless its target is PROFILE, or a post that is not a draft fails with 400 REDDIT_SUBREDDIT_REQUIRED or REDDIT_TITLE_REQUIRED. REDDIT takes TEXT, IMAGE, VIDEO or CAROUSEL (2 to 10 images): text up to 30000 characters, JPEG, PNG, WebP or GIF images up to 20 MB each, or one MP4, MOV or WebM video up to 1 GB and 4 seconds to 15 minutes long. Reddit has no first comments, threads or analytics.",
    }),
  ),
  snapchatConnectionIds: Type.Optional(
    Type.Array(Type.String(), {
      description:
        "Snapchat account ids from adaptlypost_accounts (platform SNAPCHAT); posts go to the account's Public Profile. A post takes exactly one IMAGE (JPEG or PNG, up to 100 MB) or one VIDEO (MP4, up to 400 MB, 5 seconds to 5 minutes long). No carousels and no text-only posts. An account without a snapchatConfigs entry posts a Public Story that stays up for one day. A story carries no text, so Snapchat drops the caption; a Spotlight takes only a video, and the text, up to 160 characters, becomes its description. Snapchat has no first comments, threads, link cards or analytics.",
    }),
  ),
  discordConnectionIds: Type.Optional(
    Type.Array(Type.String(), {
      description:
        "Discord channel ids from adaptlypost_accounts (platform DISCORD). Text up to 2000 characters, required when there is no media, and up to 10 files of 20 MB each: JPEG, PNG, GIF or WebP images and MP4, MOV or WebM videos, which can mix in one CAROUSEL. Discord Markdown works in the text. A <@&ROLE_ID> or <@USER_ID> mention notifies people; @everyone and @here notify nobody. In a forum channel each post opens its own thread, titled with the first line of the text (up to 100 characters), and a forum channel that requires a tag refuses the post. Discord has no config, first comments, threads of replies or analytics.",
    }),
  ),
  manualChannelIds: Type.Optional(
    Type.Array(Type.String(), {
      description:
        "Manual channels (\"Post it myself\", platform MANUAL in adaptlypost_accounts, such as a Substack) to plan the post for; send MANUAL in platforms too. AdaptlyPost publishes nothing there: at the post time the entry turns AWAITING_MANUAL, the post.manual_due webhook fires and the members get a reminder. Once the user posted it, call adaptlypost_mark_manual_post_posted. Manual channels are created in the AdaptlyPost app only.",
    }),
  ),
  publishManuallyAccountIds: Type.Optional(
    Type.Array(Type.String(), {
      description:
        "Connected accounts of this post that the user posts to by hand instead of AdaptlyPost publishing, by the same id used in the connection-id arrays (for Facebook, the account id in pageIds). Their entries get publishManually: true and turn AWAITING_MANUAL at the post time like a manual channel; call adaptlypost_mark_manual_post_posted once posted. An id the post does not go to is ignored.",
    }),
  ),
  pageIds: Type.Optional(
    Type.Array(Type.String(), {
      description:
        "Facebook page account ids from adaptlypost_accounts (the account id; its pageId value also works). Facebook has no connection-id array.",
    }),
  ),
};

const PlatformConfigFields = {
  tiktokConfigs: Type.Optional(
    Type.Array(
      Type.Object({
        connectionId: Type.String(),
        privacyLevel: Type.Union([
          Type.Literal("PUBLIC_TO_EVERYONE"),
          Type.Literal("MUTUAL_FOLLOW_FRIENDS"),
          Type.Literal("FOLLOWER_OF_CREATOR"),
          Type.Literal("SELF_ONLY"),
        ]),
        title: Type.Optional(
          Type.String({
            maxLength: 90,
            description:
              "Photo posts: the title shown above the description. Video posts: sent as the caption only when caption is empty.",
          }),
        ),
        caption: Type.Optional(
          Type.String({
            maxLength: 4000,
            description:
              "Photo posts: the description, up to 4000 characters. Video posts: the caption, up to 2200 characters. Falls back to title, then to the post text. A video sent with sendAsDraft can reach the TikTok inbox without a caption, because TikTok's inbox upload takes none.",
          }),
        ),
        allowComments: Type.Optional(Type.Boolean()),
        allowDuet: Type.Optional(Type.Boolean()),
        allowStitch: Type.Optional(Type.Boolean()),
        sendAsDraft: Type.Optional(
          Type.Boolean({ description: "Deliver to the creator's TikTok inbox as a draft instead of publishing." }),
        ),
        aiGenerated: Type.Optional(Type.Boolean({ description: "Mark the content as AI-generated." })),
        brandedContent: Type.Optional(Type.Boolean({ description: "Paid partnership promoting another brand." })),
        brandedContentOwnBrand: Type.Optional(Type.Boolean({ description: "Promotes the creator's own business." })),
        autoAddMusic: Type.Optional(Type.Boolean({ description: "Photo posts: let TikTok add background music." })),
      }),
      { description: "Required for TikTok: each entry needs connectionId and privacyLevel, which has no default." },
    ),
  ),
  youtubeConfigs: Type.Optional(
    Type.Array(
      Type.Object({
        connectionId: Type.String(),
        postType: Type.Optional(Type.Union([Type.Literal("VIDEO"), Type.Literal("SHORTS")])),
        videoTitle: Type.Optional(Type.String({ maxLength: 100 })),
        tags: Type.Optional(Type.Array(Type.String(), { maxItems: 20, description: "Video tags." })),
        privacyStatus: Type.Optional(
          Type.Union([Type.Literal("public"), Type.Literal("private"), Type.Literal("unlisted")]),
        ),
        license: Type.Optional(Type.Union([Type.Literal("youtube"), Type.Literal("creativeCommon")])),
        notifySubscribers: Type.Optional(Type.Boolean()),
        allowEmbedding: Type.Optional(Type.Boolean()),
        madeForKids: Type.Optional(Type.Boolean()),
        aiGenerated: Type.Optional(
          Type.Boolean({
            description:
              'Disclose altered or synthetic content, such as an AI voice, an AI avatar or realistic footage that was generated or edited. YouTube shows its "Altered or synthetic content" label on the video. Works on videos and Shorts. Omit it or send false for no label.',
          }),
        ),
        defaultAudioLanguage: Type.Optional(
          Type.Union(
            [Type.String({ maxLength: 35, pattern: "^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$" }), Type.Null()],
            {
              description:
                "Language spoken in the video's original audio, as a BCP-47 tag such as en, pt-BR or es-419, so YouTube does not treat it as another language. null clears a saved value. It does not turn off YouTube's automatic dubbing.",
            },
          ),
        ),
        captionUrl: Type.Optional(
          Type.Union([Type.String(), Type.Null()], {
            description:
              "Public URL of an SRT or VTT caption file (max 10 MB) that YouTube shows as the subtitles of the video, usually the publicUrl from adaptlypost_upload_media. It goes here and never in mediaUrls. Send it together with captionLanguage; one without the other is refused with 400. The caption is added right after the video uploads, scheduleOnYouTube included. A caption YouTube refuses leaves the video published without it: read youtubeCaptionStatus (PENDING, ADDED or FAILED) and youtubeCaptionError on the platform entry of the post. null clears the saved caption.",
          }),
        ),
        captionLanguage: Type.Optional(
          Type.Union([Type.String({ maxLength: 35, pattern: "^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$" }), Type.Null()], {
            description: "Language of the caption file, such as en or pt-BR. Required with captionUrl.",
          }),
        ),
        categoryId: Type.Optional(Type.String({ description: "YouTube video category id, such as 22." })),
        playlistId: Type.Optional(
          Type.String({
            description:
              "Playlist id from adaptlypost_list_youtube_playlists for this connectionId; the video is added to it after publishing. A playlist belongs to one channel.",
          }),
        ),
        scheduleOnYouTube: Type.Optional(
          Type.Boolean({
            description:
              "Upload the video 48 hours before scheduledAt (at once when scheduledAt is closer), as a private video with YouTube's own publish time set to scheduledAt, and YouTube publishes it at that time. Use it when the user wants to set up Test & Compare (thumbnail or title A/B tests) in YouTube Studio before the video goes public. privacyStatus must be public or left out (400 YOUTUBE_SCHEDULE_REQUIRES_PUBLIC), and a post with recurrence is refused (400 YOUTUBE_SCHEDULE_NOT_RECURRING). With scheduledAt less than 15 minutes ahead the video uploads at scheduledAt as usual. Once the upload is done the platform entry carries youtubeScheduledVideoId, and the post can no longer be unscheduled or edited (409). To change it, the user deletes it in the AdaptlyPost app and schedules it again.",
          }),
        ),
      }),
      { description: "YouTube uploads without a videoTitle publish under the caption text." },
    ),
  ),
  instagramConfigs: Type.Optional(
    Type.Array(
      Type.Object({
        connectionId: Type.String(),
        postType: Type.Optional(
          Type.Union([Type.Literal("FEED"), Type.Literal("REEL"), Type.Literal("STORY")]),
        ),
        trialGraduation: Type.Optional(
          Type.Union([Type.Literal("MANUAL"), Type.Literal("SS_PERFORMANCE")]),
        ),
        shareToStory: Type.Optional(
          Type.Boolean({
            description:
              "Also publish the same media as a story next to the FEED or REEL post. The story is its own entry in the post's platforms and succeeds, fails and retries on its own. It skips the caption, first comment, cover, collaborators, user tags, trial and audio, needs IMAGE, VIDEO or CAROUSEL, and a video must be 60 seconds or shorter. Ignored when postType is STORY.",
          }),
        ),
        collaborators: Type.Optional(
          Type.Array(Type.String({ pattern: "^@?[A-Za-z0-9._]{1,30}$" }), {
            maxItems: 3,
            description:
              "Up to 3 Instagram usernames invited as collaborators. Feed images, carousels and reels only; a story or trial reel with collaborators is a 400. Each collaborator must accept the invite in Instagram before the post shows on their profile.",
          }),
        ),
        userTags: Type.Optional(
          Type.Array(
            Type.Object({
              username: Type.String({
                pattern: "^@?[A-Za-z0-9._]{1,30}$",
                description: "Public Instagram username. A leading @ is stripped.",
              }),
              x: Type.Optional(
                Type.Number({ minimum: 0, maximum: 1, description: "0 to 1 from the left edge of the image." }),
              ),
              y: Type.Optional(
                Type.Number({ minimum: 0, maximum: 1, description: "0 to 1 from the top edge of the image." }),
              ),
            }),
            {
              maxItems: 20,
              description:
                "Up to 20 public Instagram accounts tagged in the media. One image (feed or story) or one video (Reel or story) only; a carousel or several stories with tags is a 400. A feed image needs both x and y on every tag; a story takes them optionally but never just one; a video ignores them and tags the person on the whole video. A repeated username keeps its first entry. If Instagram refuses a tag because the account is private or does not exist, the post goes out without its tags and the refused usernames come back in instagramUntaggedUsernames.",
            },
          ),
        ),
        aiGenerated: Type.Optional(
          Type.Boolean({
            description:
              'Disclose that the post was made or edited with AI. Instagram shows its "AI info" label on the post. Works on images, carousels, reels and stories, and a story made with shareToStory carries the label too.',
          }),
        ),
        audio: Type.Optional(
          Type.Object(
            {
              audioId: Type.String({
                maxLength: 64,
                description: "audioId from adaptlypost_search_instagram_audio.",
              }),
              title: Type.Optional(
                Type.String({ maxLength: 255, description: "Track title, shown in the approval prompt and stored for display." }),
              ),
              artist: Type.Optional(
                Type.String({ maxLength: 255, description: "Artist or creator, shown in the approval prompt and stored for display." }),
              ),
              audioVolume: Type.Optional(
                Type.Integer({ minimum: 1, maximum: 100, description: "Volume of the added audio, 1 to 100. Defaults to 100." }),
              ),
              videoVolume: Type.Optional(
                Type.Integer({ minimum: 1, maximum: 100, description: "Volume of the video's own sound, 1 to 100. Defaults to 100." }),
              ),
            },
            {
              description:
                "Music or an original sound added to a Reel. Needs contentType VIDEO, a postType other than STORY, and an account whose supportsInstagramAudio is true in adaptlypost_accounts.",
            },
          ),
        ),
      }),
      {
        description:
          "Instagram per-connection config. postType STORY takes IMAGE, VIDEO or CAROUSEL; a CAROUSEL story publishes each item as its own story, in order.",
      },
    ),
  ),
  facebookConfigs: Type.Optional(
    Type.Array(
      Type.Object({
        pageId: Type.String(),
        postType: Type.Optional(
          Type.Union([Type.Literal("FEED"), Type.Literal("REEL"), Type.Literal("STORY")]),
        ),
        videoTitle: Type.Optional(Type.String({ maxLength: 255 })),
        shareToStory: Type.Optional(
          Type.Boolean({
            description:
              "Also publish the same media as a story next to the FEED or REEL post. The story skips the caption, video title and text background, needs IMAGE, VIDEO or CAROUSEL, and a video must be 60 seconds or shorter. Ignored when postType is STORY.",
          }),
        ),
        textFormatPresetId: Type.Optional(
          Type.String({
            pattern: "^\\d{1,20}$",
            description:
              "Facebook's id for a colored text background, for example 106018623298955 (solid purple) or 249307305544279 (red to blue gradient). Only for contentType TEXT with no media and text up to 130 characters. Links show without a preview. If Facebook refuses the background, the post goes out as plain text.",
          }),
        ),
        imageLayout: Type.Optional(
          Type.Union([Type.Literal("GRID"), Type.Literal("CAROUSEL")], {
            description:
              "GRID (default) posts the images as a photo grid. CAROUSEL posts swipeable cards, each opening its own link from carouselCards. A carousel needs postType FEED, 2 to 5 images, no videos and one card per image; otherwise the API answers 400.",
          }),
        ),
        carouselCards: Type.Optional(
          Type.Array(
            Type.Object({
              link: Type.String({ maxLength: 2048, description: "http or https URL the card opens." }),
              title: Type.Optional(Type.String({ maxLength: 100 })),
              description: Type.Optional(Type.String({ maxLength: 200 })),
            }),
            {
              maxItems: 5,
              description:
                "One card per image, in the same order as mediaUrls. Only read when imageLayout is CAROUSEL. Facebook shows the card image and title only for links to a website the Page owns; any other link makes the post fail with a message saying so.",
            },
          ),
        ),
        link: Type.Optional(
          Type.String({
            maxLength: 2048,
            description:
              "Destination URL for a link card on a text post (http or https); the caption is posted as-is. The card shows the page's Open Graph image, title and description and opens this URL. Only for contentType TEXT with no media: anything else gets 400 LINK_CARD_TEXT_ONLY, and a private or internal address gets 400 LINK_CARD_NOT_PUBLIC. Without it, the first URL in the text becomes the card. If the platform refuses the card, the post goes out as plain text with the URL after the caption. Takes precedence over textFormatPresetId: with a link the text background is skipped.",
          }),
        ),
        aiGenerated: Type.Optional(
          Type.Boolean({
            description:
              'Disclose that the post was made or edited with AI. Facebook shows its "AI info" label on the post. Works on every contentType VIDEO post, whatever its postType (Facebook publishes every video as a reel, and a video story carries the label too), and on IMAGE and CAROUSEL posts that are not stories, which get the label from an edit sent right after they publish. Text posts and photo stories are rejected with a 400. Omit it or send false for no label.',
          }),
        ),
      }),
      {
        description:
          "Facebook per-page config. pageId must match an entry in pageIds. postType STORY takes IMAGE, VIDEO or CAROUSEL; a CAROUSEL story publishes each item as its own story.",
      },
    ),
  ),
  linkedinConfigs: Type.Optional(
    Type.Array(
      Type.Object({
        connectionId: Type.String(),
        documentTitle: Type.Optional(
          Type.String({
            maxLength: 100,
            description: "Title LinkedIn shows on a DOCUMENT post. Defaults to the file name.",
          }),
        ),
        reshareOf: Type.Optional(
          Type.String({
            maxLength: 500,
            description:
              "Reshare this LinkedIn post from the account, with the post text as the commentary. Takes a urn:li:share: or urn:li:ugcPost: URN (such as a platformPostId from adaptlypost_post_results) or a https://www.linkedin.com/feed/update/<urn> link. urn:li:activity: links are refused. The post's media is not attached on this account.",
          }),
        ),
        link: Type.Optional(
          Type.String({
            maxLength: 2048,
            description:
              "Destination URL for a link card on a text post (http or https); the caption is posted as-is. The card shows the page's Open Graph image, title and description and opens this URL. Only for contentType TEXT with no media: anything else gets 400 LINK_CARD_TEXT_ONLY, and a private or internal address gets 400 LINK_CARD_NOT_PUBLIC. Without it, the first URL in the text becomes the card. If the platform refuses the card, the post goes out as plain text with the URL after the caption. LinkedIn builds the article card from the link's Open Graph title, description and image, and shows plain text with the URL when it finds no preview. Ignored when reshareOf is set.",
          }),
        ),
      }),
      {
        description:
          "LinkedIn per-connection config: documentTitle for DOCUMENT posts, reshareOf for a reshare, link for a link card on a text post. connectionId must match linkedinConnectionIds.",
      },
    ),
  ),
  twitterConfigs: Type.Optional(
    Type.Array(
      Type.Object({
        connectionId: Type.String({ description: "An id from twitterConnectionIds." }),
        quoteOf: Type.Optional(
          Type.String({
            maxLength: 200,
            description:
              "Quote one of this account's own X posts, with the post text as the commentary: a https://x.com/<handle>/status/<id> link or the numeric post id (such as a platformPostId from adaptlypost_post_results). X only lets an account quote posts it wrote or posts that mention it, so a link naming another handle is refused before posting. The text is required, the post's media is not attached on this account, and a quote costs the same as any X post.",
          }),
        ),
        aiGenerated: Type.Optional(
          Type.Boolean({
            description:
              "Disclose that the post contains AI-generated media. Sets made_with_ai on the X post, and X labels it. Omit it or send false for no label.",
          }),
        ),
      }),
      { description: "X per-account options. connectionId must match an entry in twitterConnectionIds." },
    ),
  ),
  threadsConfigs: Type.Optional(
    Type.Array(
      Type.Object({
        connectionId: Type.String({ description: "An id from threadsConnectionIds." }),
        aiGenerated: Type.Optional(
          Type.Boolean({
            description:
              'Disclose that the post contains AI-generated content. Threads shows its "AI info" label on the post. Works on text, image, video and carousel posts; on a carousel the label covers the whole post. Thread replies do not carry it. Omit it or send false for no label.',
          }),
        ),
        topicTag: Type.Optional(
          Type.String({
            minLength: 1,
            maxLength: 50,
            pattern: "^[^.&]*$",
            description:
              "Topic of the Threads post, sent to Threads as topic_tag. Unlike a hashtag in the text, the word stays out of the post text. 1-50 characters, no periods (.) or ampersands (&). One topic per post; thread replies don't carry it.",
          }),
        ),
      }),
      { description: "Threads per-account options. connectionId must match an entry in threadsConnectionIds." },
    ),
  ),
  pinterestConfigs: Type.Optional(
    Type.Array(
      Type.Object({
        connectionId: Type.String(),
        boardId: Type.Optional(
          Type.String({
            description:
              "Board id from adaptlypost_list_pinterest_boards for this connectionId; a board belongs to one Pinterest account. Not together with boardName. Leave both out to pin to a public board named AdaptlyPost, created on the Pinterest account the first time it is needed.",
          }),
        ),
        boardName: Type.Optional(
          Type.String({
            minLength: 1,
            maxLength: 180,
            description:
              "The board's name on this connectionId's Pinterest account, used instead of boardId when the user named the board, so no lookup is needed. AdaptlyPost trims it and takes the single exact match, or else the single case-insensitive match. Fails with 400 when no board has the name or several boards share it (the message lists their ids; pass one as boardId), and never falls back to another board. Not together with boardId.",
          }),
        ),
        boardSectionId: Type.Optional(
          Type.String({
            minLength: 1,
            description:
              "A section id of the chosen board. Needs boardId or boardName. Not together with boardSectionName. Leave both section fields out to pin to the board itself.",
          }),
        ),
        boardSectionName: Type.Optional(
          Type.String({
            minLength: 1,
            maxLength: 180,
            description:
              "The name of one of the chosen board's sections, used instead of boardSectionId when the user named the section. AdaptlyPost takes the exact match, or else the case-insensitive match, and stores the section id. Fails with 400 when no section has the name, when several do (the message lists their ids; pass one as boardSectionId), when boardSectionId is also set, or when no board is given. No tool lists sections, so ask the user for the name.",
          }),
        ),
        title: Type.Optional(Type.String({ maxLength: 100 })),
        link: Type.Optional(Type.String()),
        aiGenerated: Type.Optional(
          Type.Boolean({
            description:
              'Disclose that the Pin was made or modified with AI. Sends Pinterest the AI_MODIFIED disclosure, which shows an "AI modified" label on the Pin. Works on image, video and carousel Pins. Omit it or send false for no label.',
          }),
        ),
        aiGeneratedPerson: Type.Optional(
          Type.Boolean({
            description:
              "Disclose that the Pin shows a person generated with AI. Sends Pinterest the SYNTHETIC_PERFORMER disclosure, next to AI_MODIFIED when aiGenerated is also set. Works on image, video and carousel Pins. Omit it or send false for no disclosure.",
          }),
        ),
      }),
    ),
  ),
  tumblrConfigs: Type.Optional(
    Type.Array(
      Type.Object({
        connectionId: Type.String({ description: "A blog id from tumblrConnectionIds." }),
        tags: Type.Optional(
          Type.Array(Type.String({ maxLength: 140, pattern: "^[^,]+$" }), {
            maxItems: 30,
            description: "Tumblr tags, without commas. A leading # is stripped and duplicates are dropped, ignoring case.",
          }),
        ),
        title: Type.Optional(Type.String({ maxLength: 4096, description: "Shown as a heading above the media and the text." })),
        sourceUrl: Type.Optional(Type.String({ maxLength: 2048, description: "Shown as the source link of the post." })),
      }),
      { description: "Tumblr per-blog options. connectionId must match an entry in tumblrConnectionIds." },
    ),
  ),
  wordpressConfigs: Type.Optional(
    Type.Array(
      Type.Object({
        connectionId: Type.String({ description: "A site id from wordpressConnectionIds." }),
        title: Type.Optional(
          Type.String({
            maxLength: 300,
            description: "Post title. Defaults to the first line of the text, cut to 100 characters.",
          }),
        ),
        excerpt: Type.Optional(
          Type.String({ maxLength: 1000, description: "Summary WordPress shows in post lists and feeds." }),
        ),
        categoryIds: Type.Optional(
          Type.Array(Type.Integer({ minimum: 1 }), {
            maxItems: 50,
            description:
              "Category ids from adaptlypost_list_wordpress_categories for this site. Omitted, WordPress files the post under the site's default category.",
          }),
        ),
        tags: Type.Optional(
          Type.Array(Type.String({ maxLength: 100 }), {
            maxItems: 50,
            description:
              "Tag names. A tag the site does not have yet is created when the WordPress user may manage tags, and skipped otherwise.",
          }),
        ),
        status: Type.Optional(
          Type.Union([Type.Literal("PUBLISH"), Type.Literal("DRAFT"), Type.Literal("PENDING")], {
            description:
              "What the site gets at the post's time. PUBLISH (default) publishes it live. DRAFT leaves a WordPress draft the user finishes and publishes or schedules in WordPress. PENDING submits it for review (Pending Review). Unrelated to mode DRAFT: the post must still be scheduled or published to reach the site. For DRAFT and PENDING the post's postUrl opens it in the WordPress editor.",
          }),
        ),
      }),
      { description: "WordPress per-site options. connectionId must match an entry in wordpressConnectionIds." },
    ),
  ),
  googleBusinessConfigs: Type.Optional(
    Type.Array(
      Type.Object({
        connectionId: Type.String({ description: "A location id from googleBusinessConnectionIds." }),
        topicType: Type.Union([Type.Literal("STANDARD"), Type.Literal("EVENT"), Type.Literal("OFFER")], {
          description: "STANDARD is an update. EVENT and OFFER need eventTitle, eventStart and eventEnd.",
        }),
        callToActionType: Type.Optional(
          Type.Union(
            [
              Type.Literal("BOOK"),
              Type.Literal("ORDER"),
              Type.Literal("SHOP"),
              Type.Literal("LEARN_MORE"),
              Type.Literal("SIGN_UP"),
              Type.Literal("CALL"),
            ],
            {
              description:
                "Button shown on the post. Every type except CALL needs callToActionUrl; CALL dials the phone number on the Business Profile.",
            },
          ),
        ),
        callToActionUrl: Type.Optional(Type.String({ description: "https URL the button opens. Ignored for CALL." })),
        eventTitle: Type.Optional(Type.String()),
        eventStart: Type.Optional(
          Type.String({
            pattern: "^\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2})?$",
            description: "YYYY-MM-DD or YYYY-MM-DDTHH:mm in the business's local time, with no offset.",
          }),
        ),
        eventEnd: Type.Optional(
          Type.String({
            pattern: "^\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2})?$",
            description: "YYYY-MM-DD or YYYY-MM-DDTHH:mm in the business's local time, with no offset.",
          }),
        ),
        offerCouponCode: Type.Optional(Type.String({ description: "OFFER only." })),
        offerRedeemUrl: Type.Optional(Type.String({ description: "OFFER only: https URL where the offer is redeemed." })),
        offerTerms: Type.Optional(Type.String({ description: "OFFER only: terms and conditions." })),
      }),
      {
        description:
          "Google Business Profile per-location options. Google Business Profile takes contentType TEXT or IMAGE with one JPEG or PNG image up to 5 MB, text up to 1500 characters, and no alt text.",
      },
    ),
  ),
  redditConfigs: Type.Optional(
    Type.Array(
      Type.Object({
        connectionId: Type.String({ description: "A Reddit account id from redditConnectionIds." }),
        target: Type.Optional(
          Type.Union([Type.Literal("SUBREDDIT"), Type.Literal("PROFILE")], {
            description:
              "Where the post goes. SUBREDDIT (default) posts to subreddit. PROFILE posts to the connected account's own profile (u/<username>), and ignores subreddit and flairId. When the user wants the post on their own profile, send PROFILE, never u_<username> as the subreddit. A PROFILE post still needs a title. Whether a profile takes images or video depends on that profile.",
          }),
        ),
        subreddit: Type.Optional(
          Type.String({
            pattern: "^[A-Za-z0-9_]{2,21}$",
            description:
              "Subreddit name without r/, from adaptlypost_list_reddit_subreddits for this account. Never u_<username>: for the user's own profile send target PROFILE instead. Needed unless the post is a draft or target is PROFILE (400 REDDIT_SUBREDDIT_REQUIRED).",
          }),
        ),
        title: Type.Optional(
          Type.String({
            maxLength: 300,
            description:
              "Title of the Reddit post, up to 300 characters; the post text becomes its body. Needed unless the post is a draft (400 REDDIT_TITLE_REQUIRED).",
          }),
        ),
        flairId: Type.Optional(
          Type.String({
            minLength: 1,
            description:
              "A flair id of the chosen subreddit from adaptlypost_list_reddit_subreddits. Send one when the subreddit has isFlairRequired: true, or Reddit refuses the post.",
          }),
        ),
        link: Type.Optional(
          Type.String({
            maxLength: 2048,
            description:
              "A public http or https link sent with the post. A link to a private or internal address fails with 400 REDDIT_LINK_NOT_PUBLIC.",
          }),
        ),
        nsfw: Type.Optional(Type.Boolean({ description: "Mark the post NSFW. Defaults to false." })),
      }),
      {
        description:
          "Reddit per-account options. connectionId must match an entry in redditConnectionIds, and every Reddit account of a post that is not a draft needs an entry with a title, and a subreddit unless target is PROFILE. When the user wants the post on their own profile, send target PROFILE and skip adaptlypost_list_reddit_subreddits. Otherwise call adaptlypost_list_reddit_subreddits for that account, ask the user which subreddit to post in unless they named one, and pick one whose allowImages, allowVideos or allowGalleries fits the media.",
      },
    ),
  ),
  snapchatConfigs: Type.Optional(
    Type.Array(
      Type.Object({
        connectionId: Type.String({ description: "A Snapchat account id from snapchatConnectionIds." }),
        postType: Type.Optional(
          Type.Union([Type.Literal("STORY"), Type.Literal("SPOTLIGHT")], {
            description:
              "STORY (the default) posts a Public Story, which carries no text. SPOTLIGHT posts the video to Spotlight with the post text, up to 160 characters, as its description; Snapchat reviews a Spotlight before it goes live. A Spotlight on a post without a video fails with 400 SNAPCHAT_SPOTLIGHT_VIDEO_REQUIRED, and sending the same call again fails the same way. Switch that account to STORY or attach a video.",
          }),
        ),
        storyDuration: Type.Optional(
          Type.Union(
            [Type.Literal("ONE_DAY"), Type.Literal("TWO_DAYS"), Type.Literal("THREE_DAYS"), Type.Literal("ONE_WEEK")],
            { description: "How long a story stays up. Defaults to ONE_DAY. Ignored for a Spotlight." },
          ),
        ),
      }),
      {
        description:
          "Snapchat per-account options. connectionId must match an entry in snapchatConnectionIds. An account with no entry posts a Public Story that stays up for one day.",
      },
    ),
  ),
};

const FirstComment = Type.Object({
  platform: Type.Union([
    Type.Literal("LINKEDIN"),
    Type.Literal("TWITTER"),
    Type.Literal("THREADS"),
    Type.Literal("BLUESKY"),
    Type.Literal("MASTODON"),
    Type.Literal("YOUTUBE"),
    Type.Literal("FACEBOOK"),
    Type.Literal("INSTAGRAM"),
  ]),
  text: Type.String({
    minLength: 1,
    maxLength: 10000,
    description:
      "Comment text. Limits: LINKEDIN 1250, TWITTER 280, THREADS 500, BLUESKY 300, MASTODON 500, YOUTUBE 10000, FACEBOOK 8000, INSTAGRAM 2200 characters.",
  }),
  delayMinutes: Type.Optional(
    Type.Integer({
      minimum: 0,
      maximum: 10080,
      description:
        "How many minutes after the platform publishes to post the comment, up to 10080 (7 days). Omit it or send 0 for no delay. The comment goes out within about a minute of that time; without a delay, within about a minute of the post (about two minutes on YouTube). Once the post is published the delay cannot be changed; deleting the post cancels a comment that has not gone out yet.",
    }),
  ),
  mediaUrls: Type.Optional(
    Type.Array(Type.String(), {
      maxItems: 4,
      description:
        "Images to attach to the comment, as publicUrl values from adaptlypost_upload_media. Up to 4 on TWITTER, THREADS, BLUESKY and MASTODON, 1 on FACEBOOK and LINKEDIN; INSTAGRAM and YOUTUBE comments take text only and refuse images with 400.",
    }),
  ),
});

const ThreadReplies = Type.Object({
  platform: Type.Union([
    Type.Literal("TWITTER"),
    Type.Literal("THREADS"),
    Type.Literal("BLUESKY"),
    Type.Literal("MASTODON"),
  ]),
  texts: Type.Array(Type.String({ maxLength: 25000 }), {
    maxItems: 25,
    description:
      "The replies in order, each trimmed. Limits per reply: TWITTER 280 (more on X Premium), THREADS 500, BLUESKY 300, MASTODON 500 (or the instance's limit) characters, and never more than 25000. A reply with images may be an empty string.",
  }),
  mediaUrls: Type.Optional(
    Type.Array(Type.Array(Type.String(), { maxItems: 4 }), {
      maxItems: 25,
      description:
        "Parallel to texts: the publicUrl values from adaptlypost_upload_media for each reply, up to 4 images (JPEG, PNG, GIF or WebP), and [] for a reply without images. No video.",
    }),
  ),
});

const PlatformThumbnail = Type.Object({
  platform: Type.Union([
    Type.Literal("YOUTUBE"),
    Type.Literal("FACEBOOK"),
    Type.Literal("LINKEDIN"),
    Type.Literal("INSTAGRAM"),
    Type.Literal("PINTEREST"),
    Type.Literal("TIKTOK"),
    Type.Literal("TELEGRAM"),
  ]),
  thumbnailUrl: Type.Optional(
    Type.String({
      description:
        "Image for this platform's thumbnail: an https URL or an image data URI. YOUTUBE, FACEBOOK, INSTAGRAM, LINKEDIN, PINTEREST and TELEGRAM take one; TIKTOK does not.",
    }),
  ),
  thumbnailTimestampMs: Type.Optional(
    Type.Integer({
      minimum: 0,
      description:
        "Video frame (ms from the start) to use instead. Every platform here takes one; the image wins when both are sent, and TIKTOK takes only a frame.",
    }),
  ),
});

const PlatformMedia = Type.Object({
  platform: Platform,
  mediaUrls: Type.Array(Type.String(), {
    minItems: 1,
    description:
      "publicUrl values from adaptlypost_upload_media for this platform only, no data URIs. Must match contentType: one video for VIDEO, one image for IMAGE, one document for DOCUMENT, two or more items for CAROUSEL.",
  }),
  mediaAltTexts: Type.Optional(
    Type.Array(Type.String({ maxLength: 1000 }), {
      description: 'Alt text per item, in the same order as this entry\'s mediaUrls; use "" to skip one.',
    }),
  ),
});

const PlatformAspectRatio = Type.Object({
  platform: Type.Union([Type.Literal("INSTAGRAM"), Type.Literal("TIKTOK")]),
  aspectRatio: Type.Union(
    [Type.Literal("SQUARE"), Type.Literal("PORTRAIT"), Type.Literal("VERTICAL"), Type.Literal("LANDSCAPE")],
    {
      description:
        "SQUARE is 1:1, PORTRAIT 4:5, VERTICAL 9:16, LANDSCAPE 1.91:1. INSTAGRAM takes SQUARE, PORTRAIT or LANDSCAPE; TIKTOK takes all four.",
    },
  ),
  fit: Type.Optional(
    Type.Union([Type.Literal("CROP"), Type.Literal("PAD")], {
      description:
        "CROP (default) cuts the image from the center; PAD keeps the whole image and fills the rest with a blurred copy.",
    }),
  ),
});

const PostParameters = Type.Object({
  platforms: Type.Array(Platform, {
    minItems: 1,
    description:
      "Target platforms. Each needs its matching connection-id array (pageIds for FACEBOOK) filled with ids from adaptlypost_accounts.",
  }),
  contentType: Type.Union(
    [
      Type.Literal("TEXT"),
      Type.Literal("IMAGE"),
      Type.Literal("VIDEO"),
      Type.Literal("CAROUSEL"),
      Type.Literal("DOCUMENT"),
    ],
    {
      description:
        "Must match the media supplied. CAROUSEL needs more than one mediaUrl: up to 4 on Bluesky and Mastodon, 5 on Pinterest, 10 on Instagram, Facebook, Threads, Telegram, Discord and Reddit, 20 on X, LinkedIn and WordPress, 30 on Tumblr and 35 on TikTok. DOCUMENT is LinkedIn only: exactly one PDF, PPT, PPTX, DOC or DOCX file (max 100 MB, 300 pages), titled with linkedinConfigs.",
    },
  ),
  text: Type.Optional(Type.String({ description: "Default caption shared across platforms." })),
  platformTexts: Type.Optional(
    Type.Array(Type.Object({ platform: Platform, text: Type.String() }), {
      description: "Per-platform caption overrides.",
    }),
  ),
  firstComments: Type.Optional(
    Type.Array(FirstComment, {
      description:
        "A comment posted from the same account within about a minute of the platform publishing (about two minutes on YouTube), or within about a minute of delayMinutes after it when the entry sets one, one entry per platform: a comment on LinkedIn, YouTube, Facebook and Instagram, a reply on X, Threads, Bluesky and Mastodon. The platform must be in platforms and must not also have threadReplies. Not for private or made for kids YouTube videos or Facebook and Instagram stories. A comment can carry images through mediaUrls. A failed comment never fails the post; adaptlypost_list_posts shows firstCommentStatus, firstCommentError, firstCommentDelayMinutes and firstCommentDueAt (set once the platform publishes; a PENDING comment goes out within about a minute of that time) per platform. A Facebook Page or Instagram account connected before Facebook and Instagram got first comments, or a Threads account connected before 2026-11-28, needs one reconnect, or its comment fails. On X it is not retried and is billed like any X post.",
    }),
  ),
  threadReplies: Type.Optional(
    Type.Array(ThreadReplies, {
      description:
        "Turns the post into a thread on X, Threads, Bluesky or Mastodon, one entry per platform: the post opens it and each text goes out from the same account as a reply to the one before, up to 25 replies. Each reply can carry up to 4 images through mediaUrls, uploaded with adaptlypost_upload_media like the post's own media. The platform must be in platforms and must not also have a first comment. AdaptlyPost refuses with 400 a reply with neither text nor images, a reply over the limit, more than 4 images or a video on a reply, and a second entry for one platform. Replies start about 10 seconds after the platform publishes, 2 seconds apart; a failed run is retried up to 3 times and resumes after the last reply that went out, except on X, where it is not retried and each reply is billed like any X post. A Threads account connected before 2026-11-28 needs one reconnect before its replies go out. A failed thread never fails the post; adaptlypost_list_posts shows threadStatus, threadReplyIds and threadError per platform.",
    }),
  ),
  mediaUrls: Type.Optional(
    Type.Array(Type.String(), {
      description: "publicUrl values returned by adaptlypost_upload_media. The same publicUrl may be reused across posts; do not reuse mediaUrls read back from a published post.",
    }),
  ),
  mediaAltTexts: Type.Optional(
    Type.Array(Type.String({ maxLength: 1000 }), {
      description:
        'Alt text per image, in the same order as mediaUrls; use "" to skip an image. Sent to X, Bluesky, Mastodon, Discord, Tumblr, WordPress, LinkedIn, Facebook, Instagram and Threads; Pinterest uses the first one (cut to 500 characters). TikTok, YouTube, Telegram and videos ignore it.',
    }),
  ),
  mode: Type.Union([Type.Literal("DRAFT"), Type.Literal("SCHEDULE"), Type.Literal("PUBLISH_NOW")], {
    description:
      "DRAFT: save without publishing; a scheduledAt is kept as the draft's planned date and nothing is scheduled. SCHEDULE: publish at scheduledAt, or at the next free time of the posting queue named by queueId. PUBLISH_NOW: publish immediately. SCHEDULE and PUBLISH_NOW require user approval.",
  }),
  scheduledAt: Type.Optional(
    Type.String({
      description:
        "Absolute ISO 8601 instant. Required with mode SCHEDULE unless queueId is sent, and then it must be in the future. Optional with mode DRAFT, where it is the draft's planned date: the post stays a draft, and publishing it in the AdaptlyPost app schedules it for that date. Rejected with PUBLISH_NOW and with queueId.",
    }),
  ),
  queueId: Type.Optional(
    Type.String({
      description:
        "A posting queue id from adaptlypost_list_posting_queues. Needs mode SCHEDULE and no scheduledAt: the post takes the next free time of that queue for its accounts and carries queueId from then on. Not with recurrence. Fails with 404 posting_queue_not_found (use a queue from the list), 400 posting_queue_has_no_slots (the user adds posting times in the app), 400 posting_queue_full (free a time or use another queue) or 409 posting_queue_busy (retry).",
    }),
  ),
  queuePosition: Type.Optional(
    Type.Union([Type.Literal("NEXT_FREE"), Type.Literal("FIRST")], {
      description:
        "Where the post goes in the queue named by queueId. NEXT_FREE (the default) takes the first time no other post of the same accounts holds. FIRST takes the first time of the queue and moves every post already queued one time later. Ignored without queueId.",
    }),
  ),
  timezone: Type.Optional(
    Type.String({
      description:
        "IANA timezone stored with the post for display, defaults to UTC; it does not shift scheduledAt.",
    }),
  ),
  thumbnailUrl: Type.Optional(
    Type.String({
      description:
        "Video thumbnail as an https URL or image data URI, used on every platform that takes one unless platformThumbnails overrides it.",
    }),
  ),
  thumbnailTimestampMs: Type.Optional(
    Type.Integer({
      minimum: 0,
      description:
        "Video frame (ms) to use as the thumbnail on every platform that takes one: YOUTUBE, FACEBOOK, INSTAGRAM, LINKEDIN, PINTEREST, TELEGRAM and TIKTOK. A thumbnailUrl sent with it wins everywhere except TIKTOK, and platformThumbnails overrides both.",
    }),
  ),
  platformThumbnails: Type.Optional(
    Type.Array(PlatformThumbnail, {
      description:
        "A different thumbnail for one platform of a VIDEO post, one entry per platform. Platforms without an entry use thumbnailUrl and thumbnailTimestampMs. Not for Facebook or Instagram stories.",
    }),
  ),
  platformMedia: Type.Optional(
    Type.Array(PlatformMedia, {
      description:
        "Different media for one platform, for when the post media does not fit it: a video too long for TikTok, a carousel with more images than X takes. One entry per platform, and the platform must be in platforms. TEXT posts take none. Each entry is checked against its own platform's limits only, and the post mediaUrls is no longer checked against that platform. Platforms without an entry use mediaUrls. An overridden platform does not use thumbnailUrl or thumbnailTimestampMs; give it its own through platformThumbnails. AdaptlyPost refuses with 400 an empty mediaUrls, a data URI, a second entry for one platform and media of another type. Each platform row then reads back mediaOverrideUrls and mediaOverrideAltTexts, and its mediaUrls is what that platform publishes.",
    }),
  ),
  platformAspectRatios: Type.Optional(
    Type.Array(PlatformAspectRatio, {
      description:
        "Reframe every image of an IMAGE or CAROUSEL post to one shape on INSTAGRAM or TIKTOK, one entry per platform. Not for video posts or Instagram stories. Omit a platform to keep its images as uploaded.",
    }),
  ),
  twitterKeepLinks: Type.Optional(
    Type.Boolean({
      description:
        "Keep links in the X text clickable. By default every link in X text is broken (example.com becomes example. com) because X charges over 10 times more for a post with a link. Any plan can turn this on, and each X post or reply that keeps a link costs 20 credits. An X post without a kept link is free, except on AppSumo lifetime deals, where it costs 2 credits. Ignored when the X text has no link.",
    }),
  ),
  labelIds: Type.Optional(
    Type.Array(Type.String(), {
      maxItems: 10,
      description:
        "Label ids from adaptlypost_list_labels to put on the post, for example one label per brand. Max 10. An id that is not a label of the workspace is a 400. Labels stay inside AdaptlyPost and never reach a platform.",
    }),
  ),
  recurrence: Type.Optional(Recurrence),
  ...ConnectionIdFields,
  ...PlatformConfigFields,
});

const COMMENT_PLATFORMS = ["FACEBOOK", "INSTAGRAM", "THREADS", "YOUTUBE", "BLUESKY", "MASTODON", "LINKEDIN"];
const MENTION_PLATFORMS = ["FACEBOOK", "INSTAGRAM", "THREADS", "BLUESKY", "MASTODON"];
const MESSAGE_PLATFORMS = ["FACEBOOK", "INSTAGRAM", "BLUESKY", "MASTODON"];
const REVIEW_PLATFORMS = ["GOOGLE_BUSINESS"];

const InboxStatus = Type.Union([Type.Literal("UNREAD"), Type.Literal("READ"), Type.Literal("DONE")]);

function inboxListFields(platforms: string[]) {
  return {
    accountIds: Type.Optional(
      Type.Array(Type.String(), { maxItems: 50, description: "Only these accounts, by the id from adaptlypost_accounts." }),
    ),
    platforms: Type.Optional(
      Type.Array(Type.Union(platforms.map((platform) => Type.Literal(platform))), {
        description: `Only these platforms: ${platforms.join(", ")}.`,
      }),
    ),
    statuses: Type.Optional(
      Type.Array(InboxStatus, { description: "Only items with these inbox statuses. Omit for every status." }),
    ),
    since: Type.Optional(
      Type.String({ description: "ISO 8601 date-time: only items created on the platform at or after it." }),
    ),
    search: Type.Optional(Type.String({ description: "Free-text search." })),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100, description: "1 to 100, defaults to 25." })),
    cursor: Type.Optional(
      Type.String({ description: "nextCursor from the previous page. nextCursor is null on the last page." }),
    ),
  };
}

const InboxStatusUpdate = Type.Object({
  ids: Type.Array(Type.String(), { minItems: 1, maxItems: 100, description: "1 to 100 item ids from the matching list." }),
  status: InboxStatus,
});

const CommentId = Type.String({
  description: "Inbox comment id from adaptlypost_list_inbox_comments (the id field, not platformCommentId).",
});
const MentionId = Type.String({ description: "Inbox mention id from adaptlypost_list_inbox_mentions." });
const ConversationId = Type.String({ description: "Conversation id from adaptlypost_list_inbox_conversations." });
const ReviewId = Type.String({ description: "Review id from adaptlypost_list_inbox_reviews." });

const WorkspaceRole = Type.Union(
  [Type.Literal("admin"), Type.Literal("editor"), Type.Literal("contributor"), Type.Literal("viewer")],
  {
    description:
      "Workspace role. admin: everything, including accounts, members and invitations. editor: posts, inbox and webhooks. contributor: own drafts only. viewer: read only.",
  },
);

const MemberUserId = Type.String({ description: "The member's userId from adaptlypost_list_members." });

const TEAM_NOTE =
  "Needs an Admin key (workspace.manage for workspaces, members.manage for members and invitations), and creating or deleting a workspace or removing someone from the organization also needs the key's creator to be an organization owner or admin; other keys get 403 permission_denied. Stop on that and tell the user; do not retry.";

const INBOX_WRITE_NOTE =
  "Inbox writes need an Editor or Admin key (inbox.reply) and an active plan; other roles get 403 permission_denied. A 403 inbox_reconnect_required means the account's connection lacks the permission for this channel (some Meta and Threads permissions are still in platform review) or its token expired: tell the user to reconnect the account in AdaptlyPost and do not retry.";

export default definePluginEntry({
  id: "adaptlypost",
  name: "AdaptlyPost",
  description:
    "Schedule and publish social posts to LinkedIn, X, Instagram, Facebook, TikTok, YouTube, Pinterest, Threads, Bluesky, Mastodon, Google Business Profile, Telegram, Tumblr, WordPress, Reddit, Snapchat and Discord, plan posts the user publishes by hand, read how they performed, and read and answer comments, mentions, direct messages and Google reviews.",
  register(api) {
    const cfg = (): PluginConfig => readConfig(api as { config?: unknown });
    const approvals = new ApprovalLedger();

    api.on(
      "before_tool_call",
      async (event) => {
        let approval;
        try {
          approval = await describeApproval(cfg(), event.toolName, event.params);
        } catch (error) {
          return { block: true, blockReason: error instanceof Error ? error.message : String(error) };
        }
        if (!approval) return;

        const { toolCallId, toolName, params } = event;
        if (!toolCallId) {
          return {
            block: true,
            blockReason: `${toolName} needs a human approval, and this run gives no tool call id to bind it to. Nothing was uploaded or published.`,
          };
        }
        return {
          requireApproval: {
            ...approval,
            allowedDecisions: ["allow-once", "deny"],
            timeoutMs: APPROVAL_TIMEOUT_MS,
            onResolution(decision) {
              if (decision === "allow-once") approvals.grant(toolCallId, params, approval.fallback);
            },
          },
        };
      },
      { matcher: GATED_TOOLS },
    );

    api.registerTool({
      name: "adaptlypost_accounts",
      label: "AdaptlyPost: list accounts",
      description:
        "List the social accounts connected to the token's workspace across all seventeen platforms you can post to, plus its manual channels. Returns { accounts } with id, platform, displayName, username, avatarUrl, status, pageId for Facebook pages, supportsInstagramAudio for Instagram accounts, and postingUrl for a manual channel when it has one. A manual channel (platform MANUAL, such as a Substack) is a place the user posts to by hand: put its id in manualChannelIds to plan a post for it, and AdaptlyPost publishes nothing there. For a Pinterest account, adaptlypost_list_pinterest_boards returns the boards it can pin to; for a Reddit account, adaptlypost_list_reddit_subreddits returns the subreddits it can post in; for a YouTube channel, adaptlypost_list_youtube_playlists returns its playlists; for a WordPress site, adaptlypost_list_wordpress_categories returns its categories. A Google Business Profile account (platform GOOGLE_BUSINESS) is one location: displayName is its title and username is empty. A Telegram account (platform TELEGRAM) is a channel or group: displayName is the chat title, username is its public @username without the @ (empty for a private chat) and avatarUrl is empty. A Telegram chat, Tumblr blog or WordPress site can only be connected in the AdaptlyPost app, not through this plugin. Call this before adaptlypost_create_post: it takes these ids, never usernames. Put each id in the array for its platform (linkedinConnectionIds, tiktokConnectionIds, and so on); Facebook page accounts go in pageIds, Google Business Profile locations in googleBusinessConnectionIds, Telegram chats in telegramConnectionIds, Tumblr blogs in tumblrConnectionIds, WordPress sites in wordpressConnectionIds, Reddit accounts in redditConnectionIds, Snapchat accounts in snapchatConnectionIds, Discord channels in discordConnectionIds, manual channels in manualChannelIds. adaptlypost_move_account moves an account to another workspace. status is active or unauthorized; an unauthorized account stays listed but its platform rejected the stored token (unauthorizedReason says why) and adaptlypost_create_post refuses it with 400, so skip it and tell the user to reconnect it in the dashboard, then adaptlypost_check_account to confirm. Not for post history or publishing status: use adaptlypost_list_posts or adaptlypost_post_results for those. Takes no arguments.",
      parameters: Type.Object({}),
      async execute(_toolCallId, _params, signal) {
        return jsonResult(await callApi(cfg(), "GET", "/social-accounts", { signal }));
      },
    });

    api.registerTool({
      name: "adaptlypost_check_account",
      label: "AdaptlyPost: re-check an account",
      description:
        "Ask the platform right now whether a connected account's stored token still works, and return its fresh status. Facebook pages only (other platforms return 400). Use it after the user says they reconnected a page that adaptlypost_accounts listed as unauthorized, or when a post failed with a token error and you want to confirm the page is back before scheduling to it again. Returns { id, platform, displayName, pageId, status, unauthorizedReason, checkedAt }; a rejected token marks the page unauthorized, a working token clears an earlier mark. Pages are also re-checked automatically twice a day, so do not poll this.",
      parameters: Type.Object({
        account_id: Type.String({
          description: "The account id from adaptlypost_accounts (or the Facebook pageId).",
        }),
      }),
      async execute(_toolCallId, params, signal) {
        const { account_id: accountId } = params as { account_id: string };
        return jsonResult(
          await callApi(cfg(), "POST", `/social-accounts/${encodeURIComponent(accountId)}/check`, {
            signal,
          }),
        );
      },
    });

    api.registerTool({
      name: REMOVE_ACCOUNT_TOOL,
      label: "AdaptlyPost: remove an account",
      description:
        "Disconnect a social account from the token's workspace, the same as removing it on the Connectors page: its stored login is deleted, pending and recurring posts stop publishing to it, and it stops counting toward the plan. Works on unauthorized accounts too, so use it when the user wants a disabled account cleaned up rather than reconnected. For a Facebook page only that page goes; other pages from the same login stay. A removed Telegram chat stops getting posts, but the bot stays in the chat until someone removes it in Telegram. Irreversible, so every call pauses for the user's approval; bringing the account back means connecting it again in the AdaptlyPost app. Needs an Admin key; other roles are refused before the prompt. Returns { id, platform, displayName, pageId, removed: true }.",
      parameters: Type.Object({
        account_id: Type.String({
          description: "The account id from adaptlypost_accounts (or the Facebook pageId).",
        }),
      }),
      async execute(toolCallId, params, signal) {
        approvals.consume(toolCallId, REMOVE_ACCOUNT_TOOL, params);
        const { account_id: accountId } = params as { account_id: string };
        return jsonResult(
          await callApi(cfg(), "DELETE", `/social-accounts/${encodeURIComponent(accountId)}`, { signal }),
        );
      },
    });

    api.registerTool({
      name: "adaptlypost_preview_account_move",
      label: "AdaptlyPost: preview an account move",
      description:
        "Check whether a connected account can move to another workspace of the same organization, without moving anything, and count what would go with it. Returns { id, platform, displayName, pageId (Facebook), workspaceId, movingPostCount, splittingPostCount }: movingPostCount is the draft and scheduled posts that go to this account only, which move whole and leave their labels, posting queue and recurring series behind; splittingPostCount is the draft and scheduled posts that also go to other accounts, whose part for this account becomes its own post in the target workspace. Show the user the account, the target workspace and these counts, and confirm both with them before calling adaptlypost_move_account. It does not check the target workspace's connection limit; only the move does. Needs an Admin key (accounts.manage), and the key's creator must be an organization owner or admin, or it fails with 403 permission_denied. Fails with 404 when the account is not in this workspace or the target workspace is not in the organization. Nothing changes.",
      parameters: Type.Object({
        account_id: Type.String({
          description: "The account id from adaptlypost_accounts (or the Facebook pageId).",
        }),
        workspace_id: Type.String({
          description: "The workspace to move the account to, an id from adaptlypost_list_workspaces in the same organization.",
        }),
      }),
      async execute(_toolCallId, params, signal) {
        const { account_id: accountId, workspace_id: workspaceId } = params as {
          account_id: string;
          workspace_id: string;
        };
        return jsonResult(
          await callApi(cfg(), "GET", `/social-accounts/${encodeURIComponent(accountId)}/move-preview`, {
            query: { workspaceId },
            signal,
          }),
        );
      },
    });

    api.registerTool({
      name: MOVE_ACCOUNT_TOOL,
      label: "AdaptlyPost: move an account to another workspace",
      description:
        "Move a connected account, with its stored login, to another workspace of the same organization, the way the Connectors page does. It takes its analytics, inbox, drafts and scheduled posts along: posts for this account only move whole, and a post shared with accounts that stay is split so the part for this account moves. Recurring posts and RSS feeds keep running without it. Call adaptlypost_preview_account_move first and confirm the account and the target workspace with the user; never move on your own judgment. Every call pauses for the user's approval, and the prompt names the account, the target workspace and how many posts move or split. Needs an Admin key (accounts.manage), and the key's creator must be an organization owner or admin, or it fails with 403 permission_denied. Fails with 404 when the account is not in this workspace or the target workspace is not in the organization, and with 409 workspace_connection_limit_reached when the target workspace has used its connection limit (the user frees a connection there first). Returns { id, platform, displayName, pageId, workspaceId, moved: true }; the account keeps its id but leaves this key's workspace, so this key no longer sees it.",
      parameters: Type.Object({
        account_id: Type.String({
          description: "The account id from adaptlypost_accounts (or the Facebook pageId).",
        }),
        workspace_id: Type.String({
          description: "The workspace to move the account to, an id from adaptlypost_list_workspaces in the same organization.",
        }),
      }),
      async execute(toolCallId, params, signal) {
        approvals.consume(toolCallId, MOVE_ACCOUNT_TOOL, params);
        const { account_id: accountId, workspace_id: workspaceId } = params as {
          account_id: string;
          workspace_id: string;
        };
        return jsonResult(
          await callApi(cfg(), "POST", `/social-accounts/${encodeURIComponent(accountId)}/move`, {
            body: { workspaceId },
            signal,
          }),
        );
      },
    });

    api.registerTool({
      name: "adaptlypost_search_instagram_audio",
      label: "AdaptlyPost: search Instagram audio",
      description:
        "Search Instagram music and original sounds to add to a Reel. Only works for an Instagram account whose supportsInstagramAudio is true in adaptlypost_accounts (connected through Facebook); other accounts get a 400, as does a search Instagram rejects. Leave out searchQuery for trending audio. Returns { audio } with audioId, audioType, title, displayArtist (music), igUsername (original sounds), durationMs, coverArtworkUrl, profilePictureUrl, previewUrl (expires after about 1.5 days), instagramUrl and isAdsEligible. Pass the chosen audioId, with its title and artist, as instagramConfigs[].audio in adaptlypost_create_post. Only audio Meta cleared for third-party publishing is returned, which can differ from what the Instagram app shows.",
      parameters: Type.Object({
        account_id: Type.String({
          description: "Instagram account id from adaptlypost_accounts with supportsInstagramAudio true.",
        }),
        audioType: Type.Union([Type.Literal("music"), Type.Literal("original_sound")], {
          description: "music for licensed tracks, original_sound for sounds from other Instagram posts.",
        }),
        searchQuery: Type.Optional(
          Type.String({ maxLength: 100, description: "Keyword filter. Leave out for trending audio." }),
        ),
      }),
      async execute(_toolCallId, params, signal) {
        const { account_id: accountId, ...query } = params as {
          account_id: string;
          audioType: string;
          searchQuery?: string;
        };
        return jsonResult(
          await callApi(cfg(), "GET", `/social-accounts/${encodeURIComponent(accountId)}/instagram-audio`, {
            query,
            signal,
          }),
        );
      },
    });

    api.registerTool({
      name: "adaptlypost_list_pinterest_boards",
      label: "AdaptlyPost: list Pinterest boards",
      description:
        "List the boards a connected Pinterest account can pin to, secret boards included. Returns { boards } with id, name, description, privacy (PUBLIC, PROTECTED or SECRET) and pinCount. Call it before posting to Pinterest when the user has not named a board, ask which board to pin to, and pass that board's id as pinterestConfigs[].boardId in adaptlypost_create_post. When the user already named the board, skip this call and pass the name as pinterestConfigs[].boardName instead. A board belongs to one Pinterest account, so call it once per Pinterest account. A post sent without a boardId or boardName goes to a public board named AdaptlyPost, created on the Pinterest account the first time it is needed. Fails with 404 when account_id is not a Pinterest account in the token's workspace, and with 400 when Pinterest refuses the request, which usually means the user must reconnect the account in the AdaptlyPost app. Nothing is posted.",
      parameters: Type.Object({
        account_id: Type.String({
          description: "Pinterest account id from adaptlypost_accounts.",
        }),
      }),
      async execute(_toolCallId, params, signal) {
        const { account_id: accountId } = params as { account_id: string };
        return jsonResult(
          await callApi(cfg(), "GET", `/social-accounts/${encodeURIComponent(accountId)}/pinterest-boards`, {
            signal,
          }),
        );
      },
    });

    api.registerTool({
      name: "adaptlypost_list_reddit_subreddits",
      label: "AdaptlyPost: list Reddit subreddits",
      description:
        "List the subreddits a connected Reddit account can post to. Returns { subreddits } with name, allowImages, allowVideos, allowGalleries (whether a CAROUSEL post is allowed), isFlairRequired and flairs ({ id, text }, moderator-only flairs left out); allowImages, allowVideos and allowGalleries are null when Reddit does not say, and isFlairRequired is null when Reddit did not answer for that subreddit. Call it before posting to a subreddit, ask the user which subreddit to post in unless they already named one, and pass its name as redditConfigs[].subreddit in adaptlypost_create_post, with a title. When isFlairRequired is true, ask which flair to use and pass its id as redditConfigs[].flairId, or Reddit refuses the post. Pick a subreddit whose allow flags fit the post's media. To post on the account's own profile, skip this tool and send redditConfigs[].target PROFILE with a title; never pass u_<username> as a subreddit. A subreddit list belongs to one Reddit account, so call it once per Reddit account. An empty list means Reddit could not be read for the account right now. Fails with 404 when account_id is not a Reddit account in the token's workspace. Nothing is posted.",
      parameters: Type.Object({
        account_id: Type.String({
          description: "Reddit account id from adaptlypost_accounts.",
        }),
      }),
      async execute(_toolCallId, params, signal) {
        const { account_id: accountId } = params as { account_id: string };
        return jsonResult(
          await callApi(cfg(), "GET", `/social-accounts/${encodeURIComponent(accountId)}/reddit-subreddits`, {
            signal,
          }),
        );
      },
    });

    api.registerTool({
      name: "adaptlypost_list_youtube_playlists",
      label: "AdaptlyPost: list YouTube playlists",
      description:
        "List the playlists of a connected YouTube channel, private and unlisted ones included. Returns { playlists } with id, title, privacyStatus (public, unlisted or private) and itemCount. Call it when the user wants the video added to a playlist, match the playlist they named or ask which one, and pass its id as youtubeConfigs[].playlistId in adaptlypost_create_post. A playlist belongs to one channel, so call it once per YouTube account. Fails with 404 when account_id is not a YouTube account in the token's workspace, and with 400 when YouTube refuses the request, which usually means the user must reconnect the account in the AdaptlyPost app. Nothing is posted.",
      parameters: Type.Object({
        account_id: Type.String({
          description: "YouTube account id from adaptlypost_accounts.",
        }),
      }),
      async execute(_toolCallId, params, signal) {
        const { account_id: accountId } = params as { account_id: string };
        return jsonResult(
          await callApi(cfg(), "GET", `/social-accounts/${encodeURIComponent(accountId)}/youtube-playlists`, {
            signal,
          }),
        );
      },
    });

    api.registerTool({
      name: "adaptlypost_list_labels",
      label: "AdaptlyPost: list labels",
      description:
        "List the labels of the token's workspace, sorted by name. Returns { labels } with id, name and color (a hex such as #3B82F6). Call it when the user wants a post filed under a label, for example one label per brand: match the label they named or ask which one, and pass its id in labelIds of adaptlypost_create_post, in label_ids of adaptlypost_set_post_labels to change the labels of an existing post, or in labelIds of adaptlypost_list_posts to list the posts carrying it. When no label has the name the user gave, create it with adaptlypost_create_label. Takes no arguments. Nothing is posted.",
      parameters: Type.Object({}),
      async execute(_toolCallId, _params, signal) {
        return jsonResult(await callApi(cfg(), "GET", "/labels", { signal }));
      },
    });

    api.registerTool({
      name: "adaptlypost_create_label",
      label: "AdaptlyPost: create a label",
      description:
        "Create a label in the workspace. Pass its id in labelIds when you create or update a post. Needs posts.draft, so Contributor keys can create labels. Names are unique per workspace (409 if taken); up to 100 labels. Call it when no label from adaptlypost_list_labels has the name the user wants; on 409 take the existing label's id from adaptlypost_list_labels. Returns the label { id, name, color }. Labels stay inside AdaptlyPost and never reach a platform, so it needs no approval. Renaming and deleting labels stay in the AdaptlyPost app. Nothing is posted.",
      parameters: Type.Object({
        name: Type.String({
          minLength: 1,
          maxLength: 40,
          description: "Label name, 1-40 characters, trimmed before it is saved. Unique within the workspace.",
        }),
        color: Type.String({
          pattern: "^#[0-9A-Fa-f]{6}$",
          description: "Hex color #RRGGBB, such as #3B82F6. Stored upper-case. Ask the user when they did not name one.",
        }),
      }),
      async execute(_toolCallId, params, signal) {
        return jsonResult(await callApi(cfg(), "POST", "/labels", { body: params, signal }));
      },
    });

    api.registerTool({
      name: "adaptlypost_list_wordpress_categories",
      label: "AdaptlyPost: list WordPress categories",
      description:
        "List the categories of a connected WordPress site, sorted by name. Returns { categories } with id, name and parentId (null for a top-level category). Call it when the user names categories for a WordPress post, match the names to ids, and pass those ids as wordpressConfigs[].categoryIds in adaptlypost_create_post. Categories belong to one site, so call it once per WordPress account. A post sent without categoryIds goes to the site's default category. Fails with 404 when account_id is not a WordPress account in the token's workspace, and with an error carrying the reason when the site refuses the request or cannot be reached, which may mean the user must reconnect the site in the AdaptlyPost app. Nothing is posted.",
      parameters: Type.Object({
        account_id: Type.String({
          description: "WordPress account id from adaptlypost_accounts.",
        }),
      }),
      async execute(_toolCallId, params, signal) {
        const { account_id: accountId } = params as { account_id: string };
        return jsonResult(
          await callApi(cfg(), "GET", `/social-accounts/${encodeURIComponent(accountId)}/wordpress-categories`, {
            signal,
          }),
        );
      },
    });

    api.registerTool({
      name: "adaptlypost_resolve_linkedin_organization",
      label: "AdaptlyPost: look up a LinkedIn company page",
      description:
        "Look up a LinkedIn company page so a LinkedIn post can mention (tag) it. Takes the page URL (https://www.linkedin.com/company/acme/), its vanity name (acme, the part after linkedin.com/company/) or @acme. LinkedIn only matches the exact vanity name, so this is not a search: 'acm' or a company name with spaces finds nothing, and you should ask the user for the page URL when you do not know the vanity name. Returns { organization } with id, name, vanityName (null when the page has none), urn and mention, or organization null when no page has that vanity name. Paste mention as it is into the LinkedIn text of adaptlypost_create_post; when the post also goes to other platforms, put it in platformTexts for LINKEDIN, because other platforms show the mention syntax as raw text. Fails with linkedin_organization_query_invalid (400) when the query is neither a page URL nor a vanity name, and linkedin_organization_lookup_unavailable (400) when no LinkedIn account of the workspace could run the lookup: tell the user to connect or reconnect a LinkedIn account in AdaptlyPost, ideally a company page they administer. Nothing is posted.",
      parameters: Type.Object({
        query: Type.String({
          minLength: 1,
          maxLength: 300,
          description: "Company page URL (https://www.linkedin.com/company/acme/), vanity name (acme) or @acme.",
        }),
      }),
      async execute(_toolCallId, params, signal) {
        const { query } = params as { query: string };
        return jsonResult(await callApi(cfg(), "GET", "/linkedin-organizations/lookup", { query: { query }, signal }));
      },
    });

    api.registerTool({
      name: "adaptlypost_search_linkedin_followers",
      label: "AdaptlyPost: search LinkedIn followers",
      description:
        "Search the people who follow a LinkedIn company page, by name or profile URL, and get the mention to paste into a LinkedIn post from that page. account_id must be a LinkedIn company page account from adaptlypost_accounts (supportsLinkedInFollowerSearch true); a personal profile, another platform or an unknown id fails with 404. query is part of a follower's name (at least 3 characters, no digits, at most one space, and at least 6 characters when it holds a dot or a space) or a profile URL (https://www.linkedin.com/in/<handle>/). Returns { followers } with id, urn, firstName, lastName, headline and mention. A name search finds only people who follow the page, and followers is empty when nobody matches; when several match, ask the user which one. A profile URL finds the person whether or not they follow, but returns only id and urn, so mention is null: write @[Full Name](urn:li:person:<id>) with the full name exactly as their profile shows it, or LinkedIn posts it as plain text. Paste mention as it is into the LinkedIn text of adaptlypost_create_post; when the post also goes to other platforms, put it in platformTexts for LINKEDIN, because other platforms show the mention syntax as raw text. Fails with linkedin_follower_query_invalid (400) when the query breaks those rules, so fix it rather than retrying; linkedin_follower_mentions_reconnect_required (403) when the page was connected before AdaptlyPost asked LinkedIn for follower access, and linkedin_follower_search_forbidden (403) when LinkedIn refused, usually because the member who connected the page is no longer its admin: for both, tell the user to reconnect the page in AdaptlyPost as an admin; and linkedin_follower_search_unavailable (503) when LinkedIn failed, so try again later. Nothing is posted.",
      parameters: Type.Object({
        account_id: Type.String({
          description: "LinkedIn company page account id from adaptlypost_accounts.",
        }),
        query: Type.String({
          minLength: 1,
          maxLength: 300,
          description: "Part of a follower's name (Bry, Bry Bernabe) or a profile URL (https://www.linkedin.com/in/handle/).",
        }),
      }),
      async execute(_toolCallId, params, signal) {
        const { account_id: accountId, query } = params as { account_id: string; query: string };
        return jsonResult(
          await callApi(cfg(), "GET", `/social-accounts/${encodeURIComponent(accountId)}/linkedin-followers`, {
            query: { query },
            signal,
          }),
        );
      },
    });

    api.registerTool({
      name: UPLOAD_TOOL,
      label: "AdaptlyPost: upload media",
      description:
        "Upload images, videos, documents or YouTube caption files to AdaptlyPost storage and return public URLs for adaptlypost_create_post mediaUrls. Every call pauses for the user's approval, because stored files are public immediately, post or no post; only upload files the user named. Two sources, combinable in one call: file_paths (files inside the folders the user listed in the plugin's mediaDirs setting; hidden files are refused) and urls (public https URLs the plugin downloads and re-hosts; private and internal addresses are refused). Accepts JPEG, PNG, WebP, GIF, MP4 and QuickTime, plus PDF, PPT, PPTX, DOC and DOCX for LinkedIn DOCUMENT posts and SRT and VTT for youtubeConfigs captionUrl, checked by file content (and, for Office and SRT files, the extension). Limits: 50 MB per image, 1 GB per local video, 100 MB per document, 10 MB per caption file, 250 MB per URL. A post referencing media that was never uploaded fails with 'Media file(s) not found in storage'. Returns uploaded ({ publicUrl, key } per file) and mediaUrls; pass mediaUrls straight into the post, except the URL of a caption file, which goes in youtubeConfigs captionUrl. One publicUrl may be reused across any number of posts; the file is kept until the last post referencing it has published, so upload once and reuse.",
      parameters: Type.Object({
        file_paths: Type.Optional(
          Type.Array(Type.String(), {
            description:
              "Absolute paths inside a configured mediaDirs folder, or paths relative to the first mediaDirs folder.",
          }),
        ),
        urls: Type.Optional(
          Type.Array(Type.String(), {
            description:
              "Public https URLs to download and re-host. AdaptlyPost will not post media it does not store.",
          }),
        ),
      }),
      async execute(toolCallId, params, signal) {
        approvals.consume(toolCallId, UPLOAD_TOOL, params);
        const { file_paths: filePaths = [], urls = [] } = params as {
          file_paths?: string[];
          urls?: string[];
        };
        if (!filePaths.length && !urls.length) {
          throw new Error("Provide at least one of file_paths or urls.");
        }

        const config = cfg();
        const uploaded = [
          ...(await Promise.all(filePaths.map((p) => uploadLocalFile(config, p, signal)))),
          ...(await Promise.all(urls.map((u) => uploadRemoteUrl(config, u, signal)))),
        ];

        return jsonResult({
          uploaded,
          mediaUrls: uploaded.map((item) => item.publicUrl),
        });
      },
    });

    api.registerTool({
      name: CREATE_POST_TOOL,
      label: "AdaptlyPost: create or schedule a post",
      description:
        "Create one post for one or more platforms. mode is required and says what happens: DRAFT stores it for review in the AdaptlyPost app and needs no approval; SCHEDULE (with a future scheduledAt or a queueId) and PUBLISH_NOW pause for the user's approval of the exact content, accounts and timing, and a denied or unanswered approval publishes nothing. Pick DRAFT whenever the user has not explicitly said to post now or at a set time, and always in unattended runs. The API key carries a workspace role: a Contributor key can only draft, so SCHEDULE and PUBLISH_NOW get 403 permission_denied from AdaptlyPost unless the workspace requires approval; when the plugin knows the key cannot do what was asked, the approval prompt says so and offers to save a draft instead, and the result then carries savedAsDraft: true. Publishing runs asynchronously per platform, so the response ({ postId, queuedPlatforms, skippedPlatforms, isScheduled, scheduledAt, awaitingApproval }) is not the outcome; read adaptlypost_post_results, where each platform succeeds or fails on its own. In a workspace that requires approval, SCHEDULE and PUBLISH_NOW from any key, a Contributor key included, save the post as a draft waiting for an Admin or Editor to approve it, the approval prompt says so, and the response carries awaitingApproval: true with isScheduled false: tell the user it is waiting for approval in AdaptlyPost and was not scheduled or published yet, and do not retry it. Approving schedules it for its scheduledAt or publishes it at once when it has none. skippedPlatforms lists each platform AdaptlyPost left out of the post as { platform, reason }: when it is not empty, tell the user which platforms were skipped and why, and ask before posting again. Every account must be connected: an account whose status in adaptlypost_accounts is unauthorized makes AdaptlyPost refuse the whole post with 400, so the plugin refuses it before the approval prompt. Call adaptlypost_accounts first: each platform in platforms needs its connection-id array (linkedinConnectionIds, pageIds for Facebook, and so on). Facebook pages, Instagram, LinkedIn, Threads, Bluesky, Mastodon, Telegram, Tumblr, WordPress, Snapchat and Discord take several accounts in one post; X, Pinterest, TikTok, YouTube, Reddit and Google Business Profile take one, because those platforms forbid the same post on several accounts, so make one post per account there with its own text. TikTok needs tiktokConfigs with privacyLevel. For Pinterest, pass the board the user named as boardName in pinterestConfigs, or a boardId from adaptlypost_list_pinterest_boards, never both; with neither the pin goes to a public board named AdaptlyPost. To pin into a section of that board, pass the section the user named as boardSectionName, or its boardSectionId. To add a YouTube video to a playlist, pass a playlist id from adaptlypost_list_youtube_playlists as youtubeConfigs[].playlistId. Reddit (REDDIT) needs redditConfigs with a subreddit from adaptlypost_list_reddit_subreddits and a title, plus a flairId when the subreddit requires one. Snapchat (SNAPCHAT) takes one IMAGE or one VIDEO and posts a Public Story that stays up for one day, without the text; with snapchatConfigs, set postType SPOTLIGHT for a video with the text, up to 160 characters, as its description, or a longer storyDuration. To put the post in a posting queue, pass a queue id from adaptlypost_list_posting_queues as queueId with mode SCHEDULE and no scheduledAt; it takes the queue's next free time. For a place the user posts to by hand, put the manual channel in manualChannelIds with MANUAL in platforms, or list connected accounts in publishManuallyAccountIds; AdaptlyPost publishes nothing for those, and at the post time they wait as AWAITING_MANUAL until adaptlypost_mark_manual_post_posted. To file the post under labels, pass ids from adaptlypost_list_labels as labelIds. For a LinkedIn document (PDF, slides or Word file) use contentType DOCUMENT with that one file in mediaUrls and only LINKEDIN in platforms. Google Business Profile (GOOGLE_BUSINESS) takes TEXT or IMAGE with one JPEG or PNG up to 5 MB and text up to 1500 characters; set an event, offer or button with googleBusinessConfigs. Tumblr (TUMBLR) takes tags, a title and a source link through tumblrConfigs. WordPress (WORDPRESS) publishes the text as a blog post; set the title, excerpt, categories (ids from adaptlypost_list_wordpress_categories) and tags with wordpressConfigs. Telegram (TELEGRAM) takes TEXT, IMAGE, VIDEO or CAROUSEL with text up to 4096 characters, up to 10 images (JPEG, PNG or WebP, 10 MB each) or one MP4 or MOV video up to 50 MB; a caption over 1024 characters goes out as its own message after the media, and a video takes an image or a frame as its thumbnail through platformThumbnails. When the media does not fit one platform (a video too long for TikTok, more images than X takes), give that platform its own through platformMedia. For Instagram audio on a Reel, find an audioId with adaptlypost_search_instagram_audio. On LinkedIn, mention a company page in the text with @[Page Name](urn:li:organization:<id>); get that mention from adaptlypost_resolve_linkedin_organization with the page URL or vanity name. From a LinkedIn company page, mention a person with @[Full Name](urn:li:person:<id>); get that mention from adaptlypost_search_linkedin_followers. To reshare a LinkedIn post use linkedinConfigs[].reshareOf; to quote one of the X account's own posts use twitterConfigs[].quoteOf. For a link card on a Facebook or LinkedIn text post without the URL in the caption, set facebookConfigs[].link or linkedinConfigs[].link. The approval prompt also shows each platform's own media from platformMedia, first comments, thread replies with their image counts, LinkedIn reshares, X quotes, Facebook and LinkedIn link cards, YouTube tags, playlists and early uploads with scheduleOnYouTube, TikTok interaction settings, Instagram collaborators, user tags, audio and story sharing, Google Business Profile topics and buttons, the Pinterest board and section, Threads topics, Reddit subreddits, titles and flairs, each Snapchat account's story or Spotlight and story duration, Tumblr and WordPress titles, categories and tags, the posting queue, accounts the user posts to by hand, first comment images, and kept X links. mediaUrls must come from adaptlypost_upload_media, or the call fails with 'Media file(s) not found in storage'. Vary the caption per platform with platformTexts when posting widely: identical text across many accounts is what spam classifiers look for. To repeat the post (every Monday, daily, monthly, yearly), add recurrence with mode SCHEDULE; the response then carries recurringPostId, and postId is the first post. A recurring post cannot be a draft or include TikTok, is refused before the prompt in a workspace that requires approval (AdaptlyPost refuses it there with 400), and only the create call takes recurrence.",
      parameters: PostParameters,
      async execute(toolCallId, params, signal) {
        const post = params as Record<string, unknown> & { mode: string };
        let body = buildPostBody(post);
        let savedAsDraft = false;
        if (post.mode !== "DRAFT") {
          const { fallback } = approvals.consume(toolCallId, CREATE_POST_TOOL, params);
          if (fallback === "draft") {
            body = buildPostBody({ ...post, mode: "DRAFT" });
            savedAsDraft = true;
          }
        }
        const result = await callApi(cfg(), "POST", "/social-posts", { body, signal });
        if (!savedAsDraft) return jsonResult(result);
        return jsonResult({
          ...(result as Record<string, unknown>),
          savedAsDraft: true,
          note: `Saved as a draft instead of ${post.mode === "PUBLISH_NOW" ? "publishing" : "scheduling"}: this key's role cannot do that, and the user approved the draft. A workspace member can publish it in the AdaptlyPost app.`,
        });
      },
    });

    api.registerTool({
      name: "adaptlypost_validate_post",
      label: "AdaptlyPost: check a post without creating it",
      description:
        "Dry-run a post: takes exactly the parameters of adaptlypost_create_post and runs every check the create call runs, plus the ones that usually fail only at publish time (TikTok creator limits and video length, the YouTube upload quota, expired Instagram and Threads tokens, Mastodon attachment limits, Pinterest boards, X credits, posting queues). Nothing is created, uploaded or published, so it needs no approval, and any key that can draft may call it. Returns { valid, outcome, scheduledAt, requiredPermissions, issues, accounts, notChecked }. valid is false when any issue has severity ERROR, which means adaptlypost_create_post would refuse the post. outcome is what the create call would do: PUBLISH_NOW, SCHEDULED or DRAFT. accounts has one row per selected account with platform, connectionId, accountName, status (READY, WARNING or BLOCKED) and its issues; issues holds problems with the post as a whole. Each issue is { code, severity, message, platform, connectionId }: show the user message, and treat a code you do not know as opaque. notChecked lists what only the platform can decide at publish time, so mention it in one line: a valid report is not a guarantee. Call it after the user approved a post with video, TikTok, YouTube, Pinterest or X, or several accounts, then fix every ERROR with the user before calling adaptlypost_create_post with the same parameters. It is never required: adaptlypost_create_post runs the same checks and refuses a bad post with 400 post_validation_failed and the same issues.",
      parameters: PostParameters,
      async execute(_toolCallId, params, signal) {
        const body = buildPostBody(params as Record<string, unknown>);
        return jsonResult(await callApi(cfg(), "POST", "/social-posts/validate", { body, signal }));
      },
    });

    api.registerTool({
      name: "adaptlypost_list_posts",
      label: "AdaptlyPost: list posts",
      description:
        "List posts in the token's workspace, any status, newest first by default. Returns { posts, total, hasMore }; each post carries its status and a platforms array with per-platform status. Filters: statuses, platforms (posts targeting any of them), labelIds (posts carrying any of them, ids from adaptlypost_list_labels), and startDate/endDate, which bound scheduledAt, or createdAt for posts never scheduled. limit is 1 to 100 (default 20); page with offset while hasMore is true. Check what is already queued before adding more: stacking several posts onto one account in a short window is the most common cause of a platform restriction. Use adaptlypost_post_results for one post's per-platform outcomes and retry ids. A post created by a recurring post carries recurringPostId and occurrenceAt (the series slot it fills); both are null on other posts. Each post also carries labels, its labels as { id, name, color } sorted by name.",
      parameters: Type.Object({
        statuses: Type.Optional(
          Type.Array(PostStatus, { description: "Filter by post status; omit for all statuses." }),
        ),
        platforms: Type.Optional(
          Type.Array(Platform, { description: "Filter to posts targeting any of these platforms." }),
        ),
        labelIds: Type.Optional(
          Type.Array(Type.String(), {
            maxItems: 100,
            description: "Only posts carrying any of these labels. Label ids from adaptlypost_list_labels.",
          }),
        ),
        startDate: Type.Optional(
          Type.String({
            description:
              "Lower bound (ISO 8601) on scheduledAt, or createdAt for posts never scheduled.",
          }),
        ),
        endDate: Type.Optional(
          Type.String({
            description:
              "Upper bound (ISO 8601) on scheduledAt, or createdAt for posts never scheduled.",
          }),
        ),
        sortOrder: Type.Optional(
          Type.Union([Type.Literal("NEWEST"), Type.Literal("OLDEST")], {
            description: "NEWEST (default) or OLDEST.",
          }),
        ),
        limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100, description: "1 to 100, defaults to 20." })),
        offset: Type.Optional(
          Type.Integer({
            minimum: 0,
            description: "Posts to skip; increase by limit while hasMore is true.",
          }),
        ),
      }),
      async execute(_toolCallId, params, signal) {
        return jsonResult(
          await callApi(cfg(), "GET", "/social-posts", {
            query: params as Record<string, unknown>,
            signal,
          }),
        );
      },
    });

    api.registerTool({
      name: "adaptlypost_post_results",
      label: "AdaptlyPost: per-platform results",
      description:
        "Get one post's per-platform publishing outcomes: { postId, status, results[] } where each result has platformId, platform, accountName, status (PENDING, PUBLISHING, AWAITING_MANUAL, PUBLISHED, or FAILED), platformPostId, errorMessage, publishManually (true for a manual channel or an account the user posts to by hand), publishedAt and editableFields (what adaptlypost_edit_published_post can change on that live post right now: TEXT, TITLE, TAGS; empty until AdaptlyPost published it, and always empty on platforms that cannot edit a published post). Each platform reports separately, so read every row rather than treating a post as one pass or fail. Call this after adaptlypost_create_post or adaptlypost_retry_failed, since publishing is asynchronous and their responses only confirm queueing; poll until no row is PENDING or PUBLISHING (AWAITING_MANUAL rows wait for the user). An AWAITING_MANUAL row waits for the user to post it by hand; once they say they have, pass its platformId to adaptlypost_mark_manual_post_posted. Take platformId from FAILED rows for adaptlypost_retry_failed. A platform restriction is that platform's decision about the account and retrying will not clear it; a dead token or rejected media will.",
      parameters: Type.Object({
        post_id: Type.String({
          description: "Post id from adaptlypost_create_post or adaptlypost_list_posts.",
        }),
      }),
      async execute(_toolCallId, params, signal) {
        const { post_id: postId } = params as { post_id: string };
        return jsonResult(
          await callApi(cfg(), "GET", `/social-posts/${encodeURIComponent(postId)}/results`, { signal }),
        );
      },
    });

    api.registerTool({
      name: "adaptlypost_mark_manual_post_posted",
      label: "AdaptlyPost: mark a manual post as posted",
      description:
        "Mark one platform entry of a post as posted after the user published it by hand: a manual channel, or an account in publishManuallyAccountIds. The entry must be AWAITING_MANUAL; it becomes PUBLISHED with the optional post_url as its link, and the post status settles. AdaptlyPost publishes nothing, so it needs no approval, but call it only when the user says they posted it, never on your own, and ask for the live post's link to pass as post_url. Take platform_id from adaptlypost_post_results. Needs a key that can publish (posts.publish), plus posts.others when another member created the post. Fails with 404 manual_post_not_found when the post has no entry with that id (check the ids), 400 manual_post_not_awaiting when the entry is not waiting to be posted by hand (already marked, nothing to do) and 400 manual_post_url_refused when post_url is not a public web address (ask for a valid link); a post in another workspace answers 404. Returns the post record.",
      parameters: Type.Object({
        post_id: Type.String({ description: "Post id from adaptlypost_list_posts or adaptlypost_create_post." }),
        platform_id: Type.String({
          description: "The platformId of the AWAITING_MANUAL row from adaptlypost_post_results.",
        }),
        post_url: Type.Optional(
          Type.String({
            maxLength: 2048,
            description: "The public http or https link of the live post, shown as the entry's postUrl. Leave it out when there is none.",
          }),
        ),
      }),
      async execute(_toolCallId, params, signal) {
        const { post_id: postId, platform_id: platformId, post_url: postUrl } = params as {
          post_id: string;
          platform_id: string;
          post_url?: string;
        };
        return jsonResult(
          await callApi(
            cfg(),
            "POST",
            `/social-posts/${encodeURIComponent(postId)}/platforms/${encodeURIComponent(platformId)}/mark-posted`,
            { body: postUrl ? { postUrl } : {}, signal },
          ),
        );
      },
    });

    api.registerTool({
      name: EDIT_PUBLISHED_POST_TOOL,
      label: "AdaptlyPost: edit a live post",
      description:
        "Change the text of one live post on the platform itself: the caption, message or description, plus the title on YouTube and Pinterest and the tags on YouTube. Media never changes. It changes what the public sees right away, so every call pauses for the user's approval; before calling, read the current text with adaptlypost_list_posts or the post, then show the user the account, the platform and the exact new text (and title or tags) and get an explicit yes. Send only fields listed in the entry's editableFields (TEXT, TITLE, TAGS), read from adaptlypost_post_results or the post's platforms; it is empty until AdaptlyPost published the entry, and always empty on platforms whose API cannot edit a published post. Editable: YouTube (text as description, title, tags), Facebook Pages (text, on text and link posts only), LinkedIn, Google Business Profile, Mastodon, Telegram, Discord (text) and Pinterest (text as description, title). Instagram, Threads, TikTok, Snapchat, X, Bluesky, Reddit, Tumblr, WordPress and manual channels cannot be edited. The platform is asked first and AdaptlyPost stores the new text only once it accepts, so a refusal leaves the stored post unchanged; platformPostId stays the same, so analytics, the inbox and comments keep their link. A YouTube edit spends 51 units of the channel's API quota. Needs posts.publish (Editor or Admin), plus posts.others when another member created the post; other roles get 403 permission_denied. Errors: 404 published_post_not_found (check the ids), 400 published_post_not_published or published_post_edit_unsupported (stop, tell the user the platform does not allow it), 400 published_post_field_unsupported (drop the field), 400 published_post_edit_empty (send at least one field), 400 published_post_account_disconnected or published_post_edit_reconnect_required (ask the user to reconnect the account), 409 published_post_gone (stop), 429 published_post_edit_rate_limited (retry later), 400 published_post_edit_refused (fix the text or stop; message says why), 502 published_post_edit_unavailable (the platform may still have applied it, so read the post before retrying later), 400 post_validation_failed (shorten the text). Returns the whole post with the entry's new text.",
      parameters: Type.Object({
        post_id: Type.String({ description: "Post id from adaptlypost_list_posts or adaptlypost_create_post." }),
        platform_id: Type.String({
          description: "The platformId of the PUBLISHED row from adaptlypost_post_results, or the entry id in the post's platforms.",
        }),
        text: Type.Optional(
          Type.String({
            description:
              "The new caption, message or description. Must fit the platform's own length limit, the same one publishing checks.",
          }),
        ),
        title: Type.Optional(
          Type.String({ minLength: 1, maxLength: 100, description: "The new title. YouTube and Pinterest only." }),
        ),
        tags: Type.Optional(
          Type.Array(Type.String(), {
            maxItems: 20,
            description: "The new YouTube tags. They replace every stored tag. YouTube only.",
          }),
        ),
      }),
      async execute(toolCallId, params, signal) {
        approvals.consume(toolCallId, EDIT_PUBLISHED_POST_TOOL, params);
        const { post_id: postId, platform_id: platformId, ...body } = params as {
          post_id: string;
          platform_id: string;
          text?: string;
          title?: string;
          tags?: string[];
        };
        return jsonResult(
          await callApi(
            cfg(),
            "PATCH",
            `/social-posts/${encodeURIComponent(postId)}/platforms/${encodeURIComponent(platformId)}`,
            { body, signal },
          ),
        );
      },
    });

    api.registerTool({
      name: "adaptlypost_list_posting_queues",
      label: "AdaptlyPost: list posting queues",
      description:
        "List the posting queues of the token's workspace, oldest first. A posting queue is a set of weekly posting times; a post sent with its id as queueId takes the queue's next free time instead of a scheduledAt. Returns { postingQueues } with id, createdAt, name, timezone (the IANA zone the times are read in), status (ACTIVE, or PAUSED, which holds every queued post until the queue is resumed in the app), slots (each { weekday, minuteOfDay }, minutes after midnight, so 540 is 09:00), queuedPostCount and upcomingSlots (the next times, earliest first, whether or not a post holds them). When the user says to add a post to their queue, or to the next free slot, match the queue by name and pass its id as queueId in adaptlypost_create_post with mode SCHEDULE, with queuePosition FIRST only when they want it at the front. Queues are created and edited in the AdaptlyPost app only; a workspace has at most 20. Needs posts.read. Nothing is posted.",
      parameters: Type.Object({
        upcomingSlotsLimit: Type.Optional(
          Type.Integer({
            minimum: 0,
            maximum: 200,
            description: "How many upcoming times to list per queue, 0 to 200 (default 14).",
          }),
        ),
      }),
      async execute(_toolCallId, params, signal) {
        return jsonResult(
          await callApi(cfg(), "GET", "/posting-queues", { query: params as Record<string, unknown>, signal }),
        );
      },
    });

    api.registerTool({
      name: "adaptlypost_set_post_labels",
      label: "AdaptlyPost: set a post's labels",
      description:
        "Replace every label of one post, in any status, published posts included. label_ids takes up to 10 ids from adaptlypost_list_labels; [] removes every label. Labels stay inside AdaptlyPost and never reach a platform, so changing them on a published post changes nothing on the platform, and the call needs no approval. Needs a key that can draft posts (posts.draft). Fails with 400 when an id is not a label of the workspace or more than 10 are sent, and 404 for a post outside the token's workspace. Returns the post with its new labels, in the shape of adaptlypost_list_posts entries.",
      parameters: Type.Object({
        post_id: Type.String({
          description: "Post id from adaptlypost_list_posts or adaptlypost_create_post.",
        }),
        label_ids: Type.Array(Type.String(), {
          maxItems: 10,
          description: "Label ids from adaptlypost_list_labels. They replace every label of the post; [] removes them all.",
        }),
      }),
      async execute(_toolCallId, params, signal) {
        const { post_id: postId, label_ids: labelIds } = params as { post_id: string; label_ids: string[] };
        return jsonResult(
          await callApi(cfg(), "PUT", `/social-posts/${encodeURIComponent(postId)}/labels`, {
            body: { labelIds },
            signal,
          }),
        );
      },
    });

    api.registerTool({
      name: RETRY_TOOL,
      label: "AdaptlyPost: retry failed platforms",
      description:
        "Re-queue publishing for a post's FAILED platforms. It republishes immediately, so every call pauses for the user's approval. platform_ids takes platformId values from adaptlypost_post_results, platform names such as 'BLUESKY' (every failed row of that platform), or can be left empty to retry every failed row. Only rows with status FAILED are reset to PENDING and retried with the same content. A value matching neither a row id nor a platform of the post fails with 'Unknown retry target'; with nothing failed among the matches the call fails with 'No failed platforms to retry'. The post moves to PUBLISHING and the retry is asynchronous, so check adaptlypost_post_results for the outcome. Read each errorMessage first and retry once the cause is fixed (reconnected account, replaced media), not for a platform restriction, which repeated retries make worse. Content cannot change on retry.",
      parameters: Type.Object({
        post_id: Type.String({ description: "Post id whose platforms failed." }),
        platform_ids: Type.Optional(
          Type.Array(Type.String(), {
            description:
              "platformId values from adaptlypost_post_results or platform names such as BLUESKY. Omit to retry every FAILED row.",
          }),
        ),
      }),
      async execute(toolCallId, params, signal) {
        approvals.consume(toolCallId, RETRY_TOOL, params);
        const { post_id: postId, platform_ids: platformIds } = params as {
          post_id: string;
          platform_ids?: string[];
        };
        return jsonResult(
          await callApi(cfg(), "POST", `/social-posts/${encodeURIComponent(postId)}/retry`, {
            body: platformIds?.length ? { platformIds } : {},
            signal,
          }),
        );
      },
    });

    api.registerTool({
      name: UNSCHEDULE_TOOL,
      label: "AdaptlyPost: unschedule a post",
      description:
        "Take a SCHEDULED post, or a DRAFT that still has a date, off the calendar. It becomes an undated DRAFT with scheduledAt null, keeps its content, media and accounts, and nothing publishes until someone schedules it again in the AdaptlyPost app. Every call pauses for the user's approval. Unscheduling a SCHEDULED post needs a key that can schedule (Editor or Admin); a Contributor key can only unschedule its own dated drafts, and the plugin refuses a call the key cannot make before the prompt. Use it when the user wants a post pulled without deleting it; this plugin cannot reschedule, so tell the user to pick the new time in the app. Fails with 400 'Cannot edit post in current state' for any other status, 409 when a YouTube video of the post already waits on YouTube for its publish time (youtubeScheduledVideoId is set), and 404 for an id outside the token's workspace. Returns the post as an undated draft in the shape of adaptlypost_list_posts entries.",
      parameters: Type.Object({
        post_id: Type.String({
          description: "Id of the scheduled post, from adaptlypost_list_posts or adaptlypost_create_post.",
        }),
      }),
      async execute(toolCallId, params, signal) {
        approvals.consume(toolCallId, UNSCHEDULE_TOOL, params);
        const { post_id: postId } = params as { post_id: string };
        return jsonResult(
          await callApi(cfg(), "POST", `/social-posts/${encodeURIComponent(postId)}/unschedule`, { signal }),
        );
      },
    });

    api.registerTool({
      name: "adaptlypost_list_recurring_posts",
      label: "AdaptlyPost: list recurring posts",
      description:
        "List the recurring posts (series made by adaptlypost_create_post with recurrence) in the token's workspace. Returns { recurringPosts, total, hasMore }; each has id, status (ACTIVE, PAUSED or ENDED), pauseReason when paused, lastError, frequency, interval, weekdays, startsAt, timezone, endsOn, maxOccurrences, nextOccurrenceAt, occurrenceCount (posts created so far), the content and platforms. Only the next post of an active series exists, as a SCHEDULED post created about a day ahead; deleting that one post skips that date and the series goes on. A series pauses itself after 3 failed posts in a row (CONSECUTIVE_FAILURES), when the subscription lapses, when its creator loses workspace access, when one of its accounts is disconnected, or when a platform rejects the content. limit is 1 to 100 (default 20); page with offset while hasMore is true.",
      parameters: Type.Object({
        statuses: Type.Optional(
          Type.Array(RecurringPostStatus, { description: "Filter by series status; omit for all statuses." }),
        ),
        limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100, description: "1 to 100, defaults to 20." })),
        offset: Type.Optional(
          Type.Integer({
            minimum: 0,
            description: "Recurring posts to skip; increase by limit while hasMore is true.",
          }),
        ),
      }),
      async execute(_toolCallId, params, signal) {
        return jsonResult(
          await callApi(cfg(), "GET", "/recurring-posts", {
            query: params as Record<string, unknown>,
            signal,
          }),
        );
      },
    });

    api.registerTool({
      name: "adaptlypost_get_recurring_post",
      label: "AdaptlyPost: get a recurring post",
      description:
        "Get one recurring post by id, in the shape of adaptlypost_list_recurring_posts entries. Use it to see why a series paused (pauseReason, lastError) before resuming it, or what it will post next. Fails with 404 'Recurring post not found' for an id outside the token's workspace. Editing a series or skipping one date is only possible in the AdaptlyPost app.",
      parameters: Type.Object({ recurring_post_id: RecurringPostId }),
      async execute(_toolCallId, params, signal) {
        const { recurring_post_id: recurringPostId } = params as { recurring_post_id: string };
        return jsonResult(
          await callApi(cfg(), "GET", `/recurring-posts/${encodeURIComponent(recurringPostId)}`, { signal }),
        );
      },
    });

    api.registerTool({
      name: PAUSE_RECURRING_TOOL,
      label: "AdaptlyPost: pause a recurring post",
      description:
        "Pause a recurring post: it stops creating posts and its upcoming scheduled post is deleted. Dates missed while paused are skipped, never published late. Every call pauses for the user's approval. Needs an Editor or Admin key; a Contributor key is refused before the prompt. Returns the recurring post with status PAUSED and pauseReason USER. Resume it with adaptlypost_resume_recurring_post.",
      parameters: Type.Object({ recurring_post_id: RecurringPostId }),
      async execute(toolCallId, params, signal) {
        approvals.consume(toolCallId, PAUSE_RECURRING_TOOL, params);
        const { recurring_post_id: recurringPostId } = params as { recurring_post_id: string };
        return jsonResult(
          await callApi(cfg(), "POST", `/recurring-posts/${encodeURIComponent(recurringPostId)}/pause`, { signal }),
        );
      },
    });

    api.registerTool({
      name: RESUME_RECURRING_TOOL,
      label: "AdaptlyPost: resume a recurring post",
      description:
        "Resume a paused recurring post. It continues from the next date after now; dates missed while paused are not published. Every call pauses for the user's approval, since the series starts posting its saved content again. If it paused itself, read pauseReason and lastError with adaptlypost_get_recurring_post and fix the cause first (reconnect the account, renew the subscription, fix the content). Needs an Editor or Admin key; a Contributor key is refused before the prompt. Returns the recurring post; a series whose end already passed comes back ENDED.",
      parameters: Type.Object({ recurring_post_id: RecurringPostId }),
      async execute(toolCallId, params, signal) {
        approvals.consume(toolCallId, RESUME_RECURRING_TOOL, params);
        const { recurring_post_id: recurringPostId } = params as { recurring_post_id: string };
        return jsonResult(
          await callApi(cfg(), "POST", `/recurring-posts/${encodeURIComponent(recurringPostId)}/resume`, { signal }),
        );
      },
    });

    api.registerTool({
      name: DELETE_RECURRING_TOOL,
      label: "AdaptlyPost: delete a recurring post",
      description:
        "Delete a recurring post for good: the series stops and its upcoming scheduled post is deleted. Posts that already went out are kept on AdaptlyPost and on each network. Irreversible, so every call pauses for the user's approval; prefer adaptlypost_pause_recurring_post when the user may want it back. To skip one date only, delete nothing here: the user skips it in the AdaptlyPost app. Needs an Editor or Admin key; a Contributor key is refused before the prompt. Returns { deleted: true }.",
      parameters: Type.Object({ recurring_post_id: RecurringPostId }),
      async execute(toolCallId, params, signal) {
        approvals.consume(toolCallId, DELETE_RECURRING_TOOL, params);
        const { recurring_post_id: recurringPostId } = params as { recurring_post_id: string };
        return jsonResult(
          await callApi(cfg(), "DELETE", `/recurring-posts/${encodeURIComponent(recurringPostId)}`, { signal }),
        );
      },
    });

    api.registerTool({
      name: "adaptlypost_analytics_overview",
      label: "AdaptlyPost: analytics overview",
      description:
        "Workspace-wide performance for a date window: views, likes, comments, shares, followers, posts published, average views per post and engagement rate, each as { value, previousValue, deltaPercent } against the window of the same length just before it. Use it for 'how did we do this month' and follower questions. partialMetrics names metrics some selected platform cannot report; a metric no platform reports is null, so say so rather than reporting zero. Connecting an account imports its posts from the last 180 days, and numbers refresh every few hours (lastSyncedAt says when). Google Business Profile reports only how often the location was seen (impressions); Mastodon, Telegram, Tumblr, WordPress, Reddit, Snapchat and Discord have no analytics. accountActivityConnectionIds lists accounts (LinkedIn personal profiles, Google Business Profile locations) counted by their account-wide activity on each day of the window instead of the lifetime totals of posts published in it; they have no rows in adaptlypost_post_analytics. Not for delivery status: adaptlypost_post_results answers 'did it publish', this answers 'how did it do'.",
      parameters: Type.Object(AnalyticsRangeFields),
      async execute(_toolCallId, params, signal) {
        return jsonResult(
          await callApi(cfg(), "GET", "/analytics/overview", {
            query: params as Record<string, unknown>,
            signal,
          }),
        );
      },
    });

    api.registerTool({
      name: "adaptlypost_post_analytics",
      label: "AdaptlyPost: per-post analytics",
      description:
        "Per-post metrics for posts published inside a date window, sorted by a metric or by publish date, paginated. Use it for 'top posts', 'which post got the most comments' and 'how did post X do'. Returns { posts, total, page, limit, hasMore }; each post has platform, publishedAt, title, permalink, connectionId, accountName and metrics { views, likes, comments, shares, saves, clicks, impressions, reach, engagementRate, plus outboundClicks on Pinterest }, with null for metrics the platform does not report. On Pinterest clicks is pin clicks plus outbound clicks, and outboundClicks counts only the clicks to the pin link, so pin clicks are clicks minus outboundClicks. Posts published outside AdaptlyPost are included with postId null. Google Business Profile posts are listed with every metric null, because Google reports only location-level impressions. Sort by VIEWS with a small limit for a top list; PUBLISHED_AT (default) for a chronological review.",
      parameters: Type.Object({
        ...AnalyticsRangeFields,
        sortBy: Type.Optional(AnalyticsSortMetric),
        page: Type.Optional(Type.Integer({ minimum: 1, description: "Page number, from 1." })),
        limit: Type.Optional(
          Type.Integer({ minimum: 1, maximum: 100, description: "Posts per page, defaults to 20." }),
        ),
      }),
      async execute(_toolCallId, params, signal) {
        return jsonResult(
          await callApi(cfg(), "GET", "/analytics/posts", {
            query: params as Record<string, unknown>,
            signal,
          }),
        );
      },
    });

    api.registerTool({
      name: "adaptlypost_inbox_summary",
      label: "AdaptlyPost: inbox summary",
      description:
        "Start here for the inbox. Returns { unread { comments, mentions, conversations, reviews }, accounts } where each account has accountId, platform, accountName, avatarUrl, needsReconnect, lastSyncedAt, lastErrorCode and, per channel (comments, mentions, messages, reviews), AVAILABLE, RECONNECT_REQUIRED or UNSUPPORTED. Comments come from Facebook, Instagram, Threads, YouTube, Bluesky, Mastodon and LinkedIn; mentions from Facebook, Instagram, Threads, Bluesky and Mastodon; direct messages from Facebook, Instagram, Bluesky and Mastodon; reviews from Google Business Profile. TikTok and X have no inbox. RECONNECT_REQUIRED means the connection lacks that channel's permission (Messenger and Instagram messages and Threads mentions depend on permissions still in platform review) or its token expired: tell the user to reconnect the account in AdaptlyPost. Each connection syncs about every 10 minutes, so new items can be up to 10 minutes old; adaptlypost_refresh_inbox asks for a sync now. Takes no arguments.",
      parameters: Type.Object({}),
      async execute(_toolCallId, _params, signal) {
        return jsonResult(await callApi(cfg(), "GET", "/inbox/summary", { signal }));
      },
    });

    api.registerTool({
      name: "adaptlypost_refresh_inbox",
      label: "AdaptlyPost: refresh the inbox",
      description:
        "Queue an inbox sync for every connected account now, instead of waiting for the next 10-minute run. Returns { queued: true } at once; the sync runs in the background, so list the inbox again after a minute. Do not call it in a loop. Needs only inbox.read, which every role holds.",
      parameters: Type.Object({}),
      async execute(_toolCallId, _params, signal) {
        return jsonResult(await callApi(cfg(), "POST", "/inbox/refresh", { signal }));
      },
    });

    api.registerTool({
      name: "adaptlypost_list_inbox_comments",
      label: "AdaptlyPost: list inbox comments",
      description:
        "List comments left on the workspace's posts, newest first. Returns { comments, total, hasMore, nextCursor }; each comment has id, accountId, platform, accountName, postId (null when the post was not published through AdaptlyPost), platformPostId, postText, postPermalink, postPublishedAt (when the commented post was published), platformCommentId, parentPlatformCommentId, isReply, author { id, name, username, avatarUrl }, text, permalink, likeCount, createdAt, status (UNREAD, READ or DONE), isHidden, isOwn, replied, repliedAt, likedByAccount and capabilities { canReply, canHide, canDelete, canLike }. Check capabilities before offering an action: a platform or comment that does not allow it answers 400 inbox_action_unsupported. Page with cursor while hasMore is true. postId takes an id from adaptlypost_list_posts; platformPostId the platform's own post id.",
      parameters: Type.Object({
        ...inboxListFields(COMMENT_PLATFORMS),
        postId: Type.Optional(Type.String({ description: "Only comments on this AdaptlyPost post." })),
        platformPostId: Type.Optional(Type.String({ description: "Only comments on this post id on the platform." })),
      }),
      async execute(_toolCallId, params, signal) {
        return jsonResult(
          await callApi(cfg(), "GET", "/inbox/comments", { query: params as Record<string, unknown>, signal }),
        );
      },
    });

    api.registerTool({
      name: "adaptlypost_get_inbox_comment",
      label: "AdaptlyPost: get an inbox comment",
      description:
        "Get one comment with its thread: { comment, parent, replies }, each in the shape of adaptlypost_list_inbox_comments entries; parent is null for a top-level comment. Use it to read the conversation before drafting a reply. Set include_post_video to also get comment.postVideoUrl, the video file of the commented Instagram or Facebook post: an expiring URL, or null when the post is not a single video or Meta returns none. All comments on a post share the video, so ask once per platformPostId. Fails with 404 inbox_item_not_found for an unknown id.",
      parameters: Type.Object({
        comment_id: CommentId,
        include_post_video: Type.Optional(
          Type.Boolean({
            description:
              "true to return the video file of the commented Instagram or Facebook post as comment.postVideoUrl. The call can take up to 8 seconds longer.",
          }),
        ),
      }),
      async execute(_toolCallId, params, signal) {
        const { comment_id: commentId, include_post_video: includePostVideo } = params as {
          comment_id: string;
          include_post_video?: boolean;
        };
        return jsonResult(
          await callApi(cfg(), "GET", `/inbox/comments/${encodeURIComponent(commentId)}`, {
            query: includePostVideo ? { includePostVideo: true } : undefined,
            signal,
          }),
        );
      },
    });

    api.registerTool({
      name: REPLY_INBOX_COMMENT_TOOL,
      label: "AdaptlyPost: reply to a comment",
      description: `Reply publicly to a comment from the account it was left on. The reply goes out immediately under the user's name, so every call pauses for the user's approval of the exact text; draft it with the user first. Limits follow the platform's comment limit: LinkedIn 1250, Threads 500, Bluesky 300, Mastodon 500, YouTube 10000, Facebook 8000, Instagram 2200 characters; empty or too long text answers 400 inbox_reply_invalid. Returns the new reply as an inbox comment. ${INBOX_WRITE_NOTE}`,
      parameters: Type.Object({
        comment_id: CommentId,
        text: Type.String({ minLength: 1, description: "The reply text, exactly as the user approved it." }),
      }),
      async execute(toolCallId, params, signal) {
        approvals.consume(toolCallId, REPLY_INBOX_COMMENT_TOOL, params);
        const { comment_id: commentId, text } = params as { comment_id: string; text: string };
        return jsonResult(
          await callApi(cfg(), "POST", `/inbox/comments/${encodeURIComponent(commentId)}/reply`, {
            body: { text },
            signal,
          }),
        );
      },
    });

    api.registerTool({
      name: HIDE_INBOX_COMMENT_TOOL,
      label: "AdaptlyPost: hide a comment",
      description: `Hide a comment on the platform, where capabilities.canHide allows it. Every call pauses for the user's approval. Returns the updated comment with isHidden true. Undo with adaptlypost_unhide_inbox_comment. ${INBOX_WRITE_NOTE}`,
      parameters: Type.Object({ comment_id: CommentId }),
      async execute(toolCallId, params, signal) {
        approvals.consume(toolCallId, HIDE_INBOX_COMMENT_TOOL, params);
        const { comment_id: commentId } = params as { comment_id: string };
        return jsonResult(
          await callApi(cfg(), "POST", `/inbox/comments/${encodeURIComponent(commentId)}/hide`, { signal }),
        );
      },
    });

    api.registerTool({
      name: UNHIDE_INBOX_COMMENT_TOOL,
      label: "AdaptlyPost: unhide a comment",
      description: `Make a hidden comment visible again. Every call pauses for the user's approval. Returns the updated comment with isHidden false. ${INBOX_WRITE_NOTE}`,
      parameters: Type.Object({ comment_id: CommentId }),
      async execute(toolCallId, params, signal) {
        approvals.consume(toolCallId, UNHIDE_INBOX_COMMENT_TOOL, params);
        const { comment_id: commentId } = params as { comment_id: string };
        return jsonResult(
          await callApi(cfg(), "POST", `/inbox/comments/${encodeURIComponent(commentId)}/unhide`, { signal }),
        );
      },
    });

    api.registerTool({
      name: "adaptlypost_like_inbox_comment",
      label: "AdaptlyPost: like a comment",
      description: `Like a comment from the account, where capabilities.canLike allows it: Facebook, Bluesky, Mastodon (a favourite) and LinkedIn. Other platforms answer 400 inbox_action_unsupported. Returns the updated comment with likedByAccount true. Like only the comments the user asked for. ${INBOX_WRITE_NOTE}`,
      parameters: Type.Object({ comment_id: CommentId }),
      async execute(_toolCallId, params, signal) {
        const { comment_id: commentId } = params as { comment_id: string };
        return jsonResult(
          await callApi(cfg(), "POST", `/inbox/comments/${encodeURIComponent(commentId)}/like`, { signal }),
        );
      },
    });

    api.registerTool({
      name: "adaptlypost_unlike_inbox_comment",
      label: "AdaptlyPost: unlike a comment",
      description: `Take back the account's like on a comment. Returns the updated comment with likedByAccount false. ${INBOX_WRITE_NOTE}`,
      parameters: Type.Object({ comment_id: CommentId }),
      async execute(_toolCallId, params, signal) {
        const { comment_id: commentId } = params as { comment_id: string };
        return jsonResult(
          await callApi(cfg(), "DELETE", `/inbox/comments/${encodeURIComponent(commentId)}/like`, { signal }),
        );
      },
    });

    api.registerTool({
      name: DELETE_INBOX_COMMENT_TOOL,
      label: "AdaptlyPost: delete a comment",
      description: `Delete a comment on the platform and in AdaptlyPost, where capabilities.canDelete allows it. Facebook, Instagram and LinkedIn delete any comment on the account's posts; YouTube, Threads, Bluesky and Mastodon only the account's own replies. Irreversible, so every call pauses for the user's approval; prefer adaptlypost_hide_inbox_comment when the user may want it back. Returns { deleted: true }. ${INBOX_WRITE_NOTE}`,
      parameters: Type.Object({ comment_id: CommentId }),
      async execute(toolCallId, params, signal) {
        approvals.consume(toolCallId, DELETE_INBOX_COMMENT_TOOL, params);
        const { comment_id: commentId } = params as { comment_id: string };
        return jsonResult(await callApi(cfg(), "DELETE", `/inbox/comments/${encodeURIComponent(commentId)}`, { signal }));
      },
    });

    api.registerTool({
      name: "adaptlypost_update_inbox_comments_status",
      label: "AdaptlyPost: mark comments",
      description: `Set the inbox status of 1 to 100 comments to UNREAD, READ or DONE. Only AdaptlyPost's inbox changes; nothing is sent to the platform. Returns { comments, unreadCount }. ${INBOX_WRITE_NOTE}`,
      parameters: InboxStatusUpdate,
      async execute(_toolCallId, params, signal) {
        return jsonResult(await callApi(cfg(), "POST", "/inbox/comments/status", { body: params, signal }));
      },
    });

    api.registerTool({
      name: "adaptlypost_list_inbox_mentions",
      label: "AdaptlyPost: list inbox mentions",
      description:
        "List posts that mention the workspace's accounts, newest first. Returns { mentions, total, hasMore, nextCursor }; each mention has id, accountId, platform, accountName, platformMentionId, author { id, name, username, avatarUrl }, text, permalink, thumbnailUrl, createdAt, status (UNREAD, READ or DONE), replied, repliedAt, capabilities { canReply } and replies [{ id, text, permalink, createdAt }]. Mentions come from Facebook, Instagram, Threads, Bluesky and Mastodon. Page with cursor while hasMore is true.",
      parameters: Type.Object(inboxListFields(MENTION_PLATFORMS)),
      async execute(_toolCallId, params, signal) {
        return jsonResult(
          await callApi(cfg(), "GET", "/inbox/mentions", { query: params as Record<string, unknown>, signal }),
        );
      },
    });

    api.registerTool({
      name: REPLY_INBOX_MENTION_TOOL,
      label: "AdaptlyPost: reply to a mention",
      description: `Reply publicly to a post that mentioned the account. The reply goes out immediately, so every call pauses for the user's approval of the exact text. Limits follow the platform's comment limit (Threads 500, Bluesky 300, Mastodon 500, Facebook 8000, Instagram 2200 characters); empty or too long text answers 400 inbox_reply_invalid. Returns the updated mention. ${INBOX_WRITE_NOTE}`,
      parameters: Type.Object({
        mention_id: MentionId,
        text: Type.String({ minLength: 1, description: "The reply text, exactly as the user approved it." }),
      }),
      async execute(toolCallId, params, signal) {
        approvals.consume(toolCallId, REPLY_INBOX_MENTION_TOOL, params);
        const { mention_id: mentionId, text } = params as { mention_id: string; text: string };
        return jsonResult(
          await callApi(cfg(), "POST", `/inbox/mentions/${encodeURIComponent(mentionId)}/reply`, {
            body: { text },
            signal,
          }),
        );
      },
    });

    api.registerTool({
      name: "adaptlypost_update_inbox_mentions_status",
      label: "AdaptlyPost: mark mentions",
      description: `Set the inbox status of 1 to 100 mentions to UNREAD, READ or DONE. Nothing is sent to the platform. Returns { mentions, unreadCount }. ${INBOX_WRITE_NOTE}`,
      parameters: InboxStatusUpdate,
      async execute(_toolCallId, params, signal) {
        return jsonResult(await callApi(cfg(), "POST", "/inbox/mentions/status", { body: params, signal }));
      },
    });

    api.registerTool({
      name: "adaptlypost_list_inbox_conversations",
      label: "AdaptlyPost: list direct messages",
      description:
        "List direct-message conversations, most recent message first. Returns { conversations, total, hasMore, nextCursor }; each has id, accountId, platform, accountName, participant { id, name, username, avatarUrl }, lastMessageText, lastMessageAt, lastMessageIsOwn, status (UNREAD, READ or DONE), repliedAt, replyWindowEndsAt, maxMessageLength and capabilities { canReply }. Messages come from Facebook, Instagram, Bluesky and Mastodon. On Facebook and Instagram a reply is only possible until replyWindowEndsAt, 24 hours after the person's last message; it is null elsewhere. Page with cursor while hasMore is true.",
      parameters: Type.Object(inboxListFields(MESSAGE_PLATFORMS)),
      async execute(_toolCallId, params, signal) {
        return jsonResult(
          await callApi(cfg(), "GET", "/inbox/conversations", { query: params as Record<string, unknown>, signal }),
        );
      },
    });

    api.registerTool({
      name: "adaptlypost_get_inbox_conversation",
      label: "AdaptlyPost: read a conversation",
      description:
        "Get one conversation with its messages: { conversation, messages } where each message has id, isOwn, text, hasAttachments and createdAt. Read it before drafting a reply. Fails with 404 inbox_item_not_found for an unknown id.",
      parameters: Type.Object({ conversation_id: ConversationId }),
      async execute(_toolCallId, params, signal) {
        const { conversation_id: conversationId } = params as { conversation_id: string };
        return jsonResult(
          await callApi(cfg(), "GET", `/inbox/conversations/${encodeURIComponent(conversationId)}`, { signal }),
        );
      },
    });

    api.registerTool({
      name: SEND_INBOX_MESSAGE_TOOL,
      label: "AdaptlyPost: send a direct message",
      description: `Send a direct message in a conversation, from the account it belongs to. It goes out immediately, so every call pauses for the user's approval of the exact text. The text must fit the conversation's maxMessageLength (400 inbox_reply_invalid otherwise). On Facebook and Instagram, after replyWindowEndsAt the call answers 400 inbox_messaging_window_closed: stop and tell the user. Returns { conversation, message }. ${INBOX_WRITE_NOTE}`,
      parameters: Type.Object({
        conversation_id: ConversationId,
        text: Type.String({ minLength: 1, description: "The message text, exactly as the user approved it." }),
      }),
      async execute(toolCallId, params, signal) {
        approvals.consume(toolCallId, SEND_INBOX_MESSAGE_TOOL, params);
        const { conversation_id: conversationId, text } = params as { conversation_id: string; text: string };
        return jsonResult(
          await callApi(cfg(), "POST", `/inbox/conversations/${encodeURIComponent(conversationId)}/messages`, {
            body: { text },
            signal,
          }),
        );
      },
    });

    api.registerTool({
      name: "adaptlypost_update_inbox_conversations_status",
      label: "AdaptlyPost: mark conversations",
      description: `Set the inbox status of 1 to 100 conversations to UNREAD, READ or DONE. Nothing is sent to the platform. Returns { conversations, unreadCount }. ${INBOX_WRITE_NOTE}`,
      parameters: InboxStatusUpdate,
      async execute(_toolCallId, params, signal) {
        return jsonResult(await callApi(cfg(), "POST", "/inbox/conversations/status", { body: params, signal }));
      },
    });

    api.registerTool({
      name: "adaptlypost_list_inbox_reviews",
      label: "AdaptlyPost: list Google reviews",
      description:
        "List Google Business Profile reviews of the connected locations, newest first. Returns { reviews, total, hasMore, nextCursor }; each has id, accountId, platform (GOOGLE_BUSINESS), accountName (the location), platformReviewId, reviewer { name, avatarUrl, isAnonymous }, rating (1 to 5), text (empty for a rating-only review), reply { text, updatedAt } or null, createdAt, updatedAt, status (UNREAD, READ or DONE), repliedAt, maxReplyLength and capabilities { canReply }. Filter with ratings and replied. Page with cursor while hasMore is true.",
      parameters: Type.Object({
        ...inboxListFields(REVIEW_PLATFORMS),
        ratings: Type.Optional(
          Type.Array(Type.Integer({ minimum: 1, maximum: 5 }), { description: "Only reviews with these star ratings." }),
        ),
        replied: Type.Optional(
          Type.Boolean({ description: "true for reviews the business answered, false for the unanswered ones." }),
        ),
      }),
      async execute(_toolCallId, params, signal) {
        return jsonResult(
          await callApi(cfg(), "GET", "/inbox/reviews", { query: params as Record<string, unknown>, signal }),
        );
      },
    });

    api.registerTool({
      name: REPLY_INBOX_REVIEW_TOOL,
      label: "AdaptlyPost: reply to a Google review",
      description: `Put the business's public reply on a Google review. Google allows one reply per review, so this replaces any reply already there. It is public at once, so every call pauses for the user's approval of the exact text. Up to 4096 bytes of UTF-8 (maxReplyLength on the review); longer or empty text answers 400 inbox_reply_invalid. Returns the updated review. ${INBOX_WRITE_NOTE}`,
      parameters: Type.Object({
        review_id: ReviewId,
        text: Type.String({ minLength: 1, description: "The reply text, exactly as the user approved it." }),
      }),
      async execute(toolCallId, params, signal) {
        approvals.consume(toolCallId, REPLY_INBOX_REVIEW_TOOL, params);
        const { review_id: reviewId, text } = params as { review_id: string; text: string };
        return jsonResult(
          await callApi(cfg(), "PUT", `/inbox/reviews/${encodeURIComponent(reviewId)}/reply`, {
            body: { text },
            signal,
          }),
        );
      },
    });

    api.registerTool({
      name: DELETE_INBOX_REVIEW_REPLY_TOOL,
      label: "AdaptlyPost: delete a Google review reply",
      description: `Delete the business's reply to a Google review; the review itself stays. Every call pauses for the user's approval. Returns the updated review with reply null. ${INBOX_WRITE_NOTE}`,
      parameters: Type.Object({ review_id: ReviewId }),
      async execute(toolCallId, params, signal) {
        approvals.consume(toolCallId, DELETE_INBOX_REVIEW_REPLY_TOOL, params);
        const { review_id: reviewId } = params as { review_id: string };
        return jsonResult(
          await callApi(cfg(), "DELETE", `/inbox/reviews/${encodeURIComponent(reviewId)}/reply`, { signal }),
        );
      },
    });

    api.registerTool({
      name: "adaptlypost_update_inbox_reviews_status",
      label: "AdaptlyPost: mark reviews",
      description: `Set the inbox status of 1 to 100 reviews to UNREAD, READ or DONE. Nothing is sent to Google. Returns { reviews, unreadCount }. ${INBOX_WRITE_NOTE}`,
      parameters: InboxStatusUpdate,
      async execute(_toolCallId, params, signal) {
        return jsonResult(await callApi(cfg(), "POST", "/inbox/reviews/status", { body: params, signal }));
      },
    });

    api.registerTool({
      name: "adaptlypost_list_workspaces",
      label: "AdaptlyPost: list workspaces",
      description:
        "List the workspaces this key can act in. An API key belongs to one workspace, so this returns that one: { workspaces } with id, name, organization { id, name }, role { key, name }, permissions, isDefault, current and can { draft, schedule, publish }. Use its id as workspaceId in adaptlypost_send_invitation, and its permissions to see what the key may do before a team change: creating or deleting workspaces needs workspace.manage, managing members and invitations needs members.manage, and only the Admin role holds either. Works with any role. Takes no arguments.",
      parameters: Type.Object({}),
      async execute(_toolCallId, _params, signal) {
        return jsonResult(await callApi(cfg(), "GET", "/workspaces", { signal }));
      },
    });

    api.registerTool({
      name: "adaptlypost_create_workspace",
      label: "AdaptlyPost: create a workspace",
      description: `Create a workspace in the key's organization. Every organization owner and admin becomes its admin; nobody else is added, so invite people with adaptlypost_send_invitation. Returns { id, name, description, organizationId, isDefault, connectionLimit, createdAt }. This key cannot act in the new workspace, so keep its id to invite people to it or delete it later. Fails with 400 when the name is taken in the organization. ${TEAM_NOTE}`,
      parameters: Type.Object({
        name: Type.String({
          minLength: 1,
          maxLength: 100,
          description: "Workspace name, unique within the organization. No < or >.",
        }),
        description: Type.Optional(Type.String({ maxLength: 500, description: "Up to 500 characters. No < or >." })),
        connectionLimit: Type.Optional(
          Type.Integer({
            minimum: 0,
            maximum: 10000,
            description: "Most social accounts the workspace may connect. Leave out for no limit.",
          }),
        ),
      }),
      async execute(_toolCallId, params, signal) {
        return jsonResult(await callApi(cfg(), "POST", "/workspaces", { body: params, signal }));
      },
    });

    api.registerTool({
      name: DELETE_WORKSPACE_TOOL,
      label: "AdaptlyPost: delete a workspace",
      description: `Delete a workspace of the key's organization with everything it holds: posts, recurring posts, RSS feeds, inbox items, API keys and connect links. Irreversible, so every call pauses for the user's approval, and the prompt names the workspace and what goes with it. Before calling, tell the user the same and get their yes. The default workspace, the organization's last workspace and a workspace that still has connected social accounts cannot be deleted (400); the plugin refuses the first and the last before the prompt when it can see them. Deleting the key's own workspace also ends this key. Returns { success }. ${TEAM_NOTE}`,
      parameters: Type.Object({
        workspace_id: Type.String({
          description:
            "Workspace id: the id adaptlypost_create_workspace returned, or one from adaptlypost_list_workspaces.",
        }),
      }),
      async execute(toolCallId, params, signal) {
        approvals.consume(toolCallId, DELETE_WORKSPACE_TOOL, params);
        const { workspace_id: workspaceId } = params as { workspace_id: string };
        return jsonResult(await callApi(cfg(), "DELETE", `/workspaces/${encodeURIComponent(workspaceId)}`, { signal }));
      },
    });

    api.registerTool({
      name: "adaptlypost_list_members",
      label: "AdaptlyPost: list members",
      description:
        "List the members of the key's workspace. Returns { members } with userId, email, firstName, lastName, role (admin, editor, contributor or viewer), organizationRoles (org-owner, org-admin or org-member) and joinedAt. Use userId for adaptlypost_remove_member and adaptlypost_remove_organization_member, and show the user the name and email, not the id. Needs members.read, which every role holds.",
      parameters: Type.Object({}),
      async execute(_toolCallId, _params, signal) {
        return jsonResult(await callApi(cfg(), "GET", "/members", { signal }));
      },
    });

    api.registerTool({
      name: REMOVE_MEMBER_TOOL,
      label: "AdaptlyPost: remove a workspace member",
      description: `Remove a member from the key's workspace and revoke their API keys and connect links there. They stay in the organization and in their other workspaces. Every call pauses for the user's approval, and the prompt names the member, their email and role. Before calling, tell the user who will be removed and get their yes. Fails with 400 for the caller's own account and for a member's last workspace (remove them from the organization instead), and with 404 when they are not a member. Returns { success }. ${TEAM_NOTE}`,
      parameters: Type.Object({ user_id: MemberUserId }),
      async execute(toolCallId, params, signal) {
        approvals.consume(toolCallId, REMOVE_MEMBER_TOOL, params);
        const { user_id: userId } = params as { user_id: string };
        return jsonResult(await callApi(cfg(), "DELETE", `/members/${encodeURIComponent(userId)}`, { signal }));
      },
    });

    api.registerTool({
      name: REMOVE_ORGANIZATION_MEMBER_TOOL,
      label: "AdaptlyPost: remove someone from the organization",
      description: `Remove a person from the organization and every workspace in it, and revoke all their API keys and connect links. Bringing them back takes a new invitation. Every call pauses for the user's approval, and the prompt names the person, their email and roles. Before calling, tell the user who will be removed and from what, and get their yes. The owner cannot be removed, and only the owner can remove an organization admin. Returns { success }. ${TEAM_NOTE}`,
      parameters: Type.Object({ user_id: MemberUserId }),
      async execute(toolCallId, params, signal) {
        approvals.consume(toolCallId, REMOVE_ORGANIZATION_MEMBER_TOOL, params);
        const { user_id: userId } = params as { user_id: string };
        return jsonResult(
          await callApi(cfg(), "DELETE", `/organization/members/${encodeURIComponent(userId)}`, { signal }),
        );
      },
    });

    api.registerTool({
      name: "adaptlypost_list_invitations",
      label: "AdaptlyPost: list invitations",
      description:
        "List the invitations that include the key's workspace, newest first. Returns { invitations, total, hasMore }; each has id, email, organizationId, organizationRole, status (pending, accepted, expired or revoked), workspaces [{ workspaceId, workspaceName, role }], expiresAt and createdAt. Only a pending invitation can be revoked. Needs members.manage (Admin keys only). limit is 1 to 100 (default 20); page with offset while hasMore is true.",
      parameters: Type.Object({
        limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100, description: "1 to 100, defaults to 20." })),
        offset: Type.Optional(
          Type.Integer({ minimum: 0, description: "Invitations to skip; increase by limit while hasMore is true." }),
        ),
      }),
      async execute(_toolCallId, params, signal) {
        return jsonResult(await callApi(cfg(), "GET", "/invitations", { query: params as Record<string, unknown>, signal }));
      },
    });

    api.registerTool({
      name: SEND_INVITATION_TOOL,
      label: "AdaptlyPost: invite someone",
      description: `Email someone an invitation to the organization that lasts 7 days. On accepting, they join with organizationRole and each listed workspace with its role, and can then do what that role allows. Every call pauses for the user's approval, and the prompt shows the email, the roles, each workspace and any credit allowance. Only invite an address the user gave, with the roles they asked for. Only the owner may invite an org-admin, and only an organization owner or admin may set creditAllowance; a key whose creator is not an organization admin may only invite org-member, to workspaces where that creator manages members, with a role no higher than their own there. Fails with 400 when the person is already invited or already a member, and 403 subscription_required when the plan has no team seat left. Returns the invitation in the shape of adaptlypost_list_invitations entries. ${TEAM_NOTE}`,
      parameters: Type.Object({
        email: Type.String({ minLength: 3, maxLength: 320, description: "The email address to invite, exactly as the user gave it." }),
        organizationRole: Type.Optional(
          Type.Union([Type.Literal("org-member"), Type.Literal("org-admin")], {
            description:
              "org-member (default) or org-admin. An organization admin reaches every workspace and manages members, invitations and workspaces; only the owner may invite one.",
          }),
        ),
        workspaces: Type.Array(
          Type.Object({
            workspaceId: Type.String({
              description: "Workspace id from adaptlypost_list_workspaces or adaptlypost_create_workspace.",
            }),
            role: WorkspaceRole,
          }),
          { minItems: 1, description: "At least one workspace, each with the role the person gets there." },
        ),
        creditAllowance: Type.Optional(
          Type.Union(
            [
              Type.Object({
                mode: Type.Literal("MONTHLY"),
                monthlyAmount: Type.Integer({
                  minimum: 1,
                  maximum: 100000,
                  description: "AI credits they may spend each plan cycle; resets every cycle.",
                }),
              }),
              Type.Object({
                mode: Type.Literal("FIXED"),
                balance: Type.Integer({
                  minimum: 0,
                  maximum: 100000,
                  description: "AI credits they may spend in total; moves only when spent or changed.",
                }),
              }),
            ],
            {
              description:
                "How many of the plan owner's AI credits they may spend. Leave out unless the user asked; only an organization owner or admin may set it.",
            },
          ),
        ),
      }),
      async execute(toolCallId, params, signal) {
        approvals.consume(toolCallId, SEND_INVITATION_TOOL, params);
        return jsonResult(await callApi(cfg(), "POST", "/invitations", { body: params, signal }));
      },
    });

    api.registerTool({
      name: REVOKE_INVITATION_TOOL,
      label: "AdaptlyPost: revoke an invitation",
      description: `Revoke a pending invitation that includes the key's workspace, so it can no longer be accepted. Every call pauses for the user's approval, and the prompt shows the email, the roles and the workspaces it would have granted. Before calling, tell the user which invitation goes and get their yes. Only the owner may revoke an invitation for an organization admin. Fails with 400 when the invitation is no longer pending and 404 when no such invitation includes this workspace. Returns the invitation with status revoked. ${TEAM_NOTE}`,
      parameters: Type.Object({
        invitation_id: Type.String({ description: "Invitation id from adaptlypost_list_invitations." }),
      }),
      async execute(toolCallId, params, signal) {
        approvals.consume(toolCallId, REVOKE_INVITATION_TOOL, params);
        const { invitation_id: invitationId } = params as { invitation_id: string };
        return jsonResult(await callApi(cfg(), "DELETE", `/invitations/${encodeURIComponent(invitationId)}`, { signal }));
      },
    });
  },
});
