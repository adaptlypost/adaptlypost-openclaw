import { lookup, type LookupAddress, type LookupOptions } from "node:dns";
import { readFile, realpath, stat } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";
import { homedir } from "node:os";
import { extname, isAbsolute, parse, relative, resolve, sep } from "node:path";

export const API_BASE_URL = "https://post.adaptlypost.com/post/api/v1";
const TOKEN_PREFIX = "adaptly_";

const MB = 1024 * 1024;
const MAX_IMAGE_BYTES = 50 * MB;
const MAX_VIDEO_BYTES = 1024 * MB;
const MAX_DOCUMENT_BYTES = 100 * MB;
const MAX_CAPTION_BYTES = 10 * MB;
const MAX_REMOTE_BYTES = 250 * MB;
const MAX_REDIRECTS = 3;
const DOWNLOAD_TIMEOUT_MS = 120_000;

export type PluginConfig = { apiToken?: string; mediaDirs?: string[] };

export function readConfig(api: { config?: unknown }): PluginConfig {
  const root = api.config as
    | { plugins?: { entries?: Record<string, { config?: PluginConfig }> } }
    | undefined;
  return root?.plugins?.entries?.["adaptlypost"]?.config ?? {};
}

function requireToken(cfg: PluginConfig): string {
  if (!cfg.apiToken) {
    throw new Error(
      "No AdaptlyPost API token configured. Set plugins.entries.adaptlypost.config.apiToken. Create a token at https://adaptlypost.com under Settings then API Tokens.",
    );
  }
  if (!cfg.apiToken.startsWith(TOKEN_PREFIX)) {
    throw new Error(
      `AdaptlyPost API tokens start with "${TOKEN_PREFIX}". The configured value does not, so the API will reject it.`,
    );
  }
  return cfg.apiToken;
}

function buildQuery(params: Record<string, unknown>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      for (const item of value) search.append(key, String(item));
    } else {
      search.append(key, String(value));
    }
  }
  const qs = search.toString();
  return qs ? `?${qs}` : "";
}

export async function callApi(
  cfg: PluginConfig,
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  options: { body?: unknown; query?: Record<string, unknown>; signal?: AbortSignal } = {},
): Promise<unknown> {
  const token = requireToken(cfg);
  const url = `${API_BASE_URL}${path}${options.query ? buildQuery(options.query) : ""}`;

  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
    redirect: "error",
    signal: options.signal,
  });

  const text = await res.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }

  if (!res.ok) {
    if (res.status === 429 && errorBody(parsed).code !== "inbox_rate_limited") {
      const retryAfter = res.headers.get("Retry-After");
      throw new Error(
        `AdaptlyPost rate limit reached (600 requests per minute per token).${retryAfter ? ` Retry after ${retryAfter}s.` : ""} Wait rather than retrying immediately.`,
      );
    }
    if (res.status === 401 || res.status === 403) meByToken.delete(token);
    throw new AdaptlyPostApiError(res.status, parsed);
  }

  return parsed;
}

type ErrorBody = {
  message?: unknown;
  code?: unknown;
  issues?: unknown;
  requiredPermission?: unknown;
  role?: unknown;
  keyRole?: unknown;
  issuerRole?: unknown;
  tokenType?: unknown;
  limitKey?: unknown;
  limit?: unknown;
  currentUsage?: unknown;
};

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

function errorBody(parsed: unknown): ErrorBody {
  return typeof parsed === "object" && parsed !== null ? (parsed as ErrorBody) : {};
}

type PostIssue = {
  code?: unknown;
  severity?: unknown;
  message?: unknown;
  platform?: unknown;
  connectionId?: unknown;
};

function issueLine(issue: PostIssue): string {
  const where = [optionalString(issue.platform), optionalString(issue.connectionId)].filter(Boolean).join(" ");
  return `${String(issue.severity ?? "ERROR")} ${String(issue.code ?? "")}${where ? ` (${where})` : ""}: ${String(issue.message ?? "")}`;
}

function planLimitSentence({ limitKey, limit, currentUsage }: ErrorBody): string {
  const key = optionalString(limitKey);
  if (!key || typeof limit !== "number") return "";
  return typeof currentUsage === "number"
    ? ` Plan limit ${key}: ${currentUsage} of ${limit} used.`
    : ` Plan limit ${key}: ${limit}.`;
}

function errorMessage(parsed: unknown): string {
  const { message, code, issues } = errorBody(parsed);
  if (code === "post_validation_failed" && Array.isArray(issues) && issues.length > 0) {
    return (issues as PostIssue[]).map(issueLine).join("; ");
  }
  if (Array.isArray(message)) return message.map(String).join("; ");
  if (message !== undefined) return String(message);
  return typeof parsed === "string" ? parsed : JSON.stringify(parsed);
}

type DeniedRoles = {
  role?: string;
  keyRole?: string;
  issuerRole?: string;
  tokenType?: string;
};

export class AdaptlyPostApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly requiredPermission?: string;
  readonly role?: string;
  readonly keyRole?: string;
  readonly issuerRole?: string;

  constructor(status: number, parsed: unknown) {
    const body = errorBody(parsed);
    const code = optionalString(body.code);
    const requiredPermission = optionalString(body.requiredPermission);
    const roles: DeniedRoles = {
      role: optionalString(body.role),
      keyRole: optionalString(body.keyRole),
      issuerRole: optionalString(body.issuerRole),
      tokenType: optionalString(body.tokenType),
    };
    super(describeApiError(status, code, errorMessage(parsed), requiredPermission, roles, planLimitSentence(body)));
    this.name = "AdaptlyPostApiError";
    this.status = status;
    this.code = code;
    this.requiredPermission = requiredPermission;
    this.role = roles.role;
    this.keyRole = roles.keyRole;
    this.issuerRole = roles.issuerRole;
  }
}

export function roleLabel(role: string): string {
  return role.charAt(0).toUpperCase() + role.slice(1);
}

function narrowingIssuerRole({ role, keyRole, issuerRole }: DeniedRoles): string | undefined {
  return keyRole && issuerRole && keyRole !== issuerRole && role === issuerRole ? issuerRole : undefined;
}

function deniedRoleSentence(roles: DeniedRoles): string {
  const issuerRole = narrowingIssuerRole(roles);
  if (issuerRole && roles.keyRole) {
    return `This key carries the ${roleLabel(roles.keyRole)} role, but the member who created it is now a ${roleLabel(issuerRole)}, so the key holds only that member's permissions.`;
  }
  if (roles.tokenType === "api_token" && roles.keyRole) return `This key has the ${roleLabel(roles.keyRole)} role.`;
  return "";
}

function describeApiError(
  status: number,
  code: string | undefined,
  message: string,
  requiredPermission: string | undefined,
  roles: DeniedRoles,
  planLimit: string,
): string {
  switch (code) {
    case "permission_denied":
      return [
        `AdaptlyPost refused this call (403 permission_denied): ${message}`,
        requiredPermission ? `Required permission: ${requiredPermission}.` : "",
        deniedRoleSentence(roles),
        narrowingIssuerRole(roles)
          ? "Stop here: a retry gets the same answer, and so does any key this member creates until a workspace admin restores their role. For a post, save it with mode DRAFT so a workspace member can publish it; otherwise tell the user that the key's creator lost the permission."
          : "Stop here: a retry or another key of the same role gets the same answer. For a post, save it with mode DRAFT so a workspace member can publish it; otherwise tell the user which permission the key lacks so they can create a key with a role that holds it.",
      ]
        .filter(Boolean)
        .join(" ");
    case "token_issuer_lost_access":
      return `AdaptlyPost rejected the key (401 token_issuer_lost_access): ${message} Stop and ask the user for a new key from a workspace member who still has access.`;
    case "post_validation_failed":
      return `AdaptlyPost refused the post (400 post_validation_failed): ${message.replace(/\.$/, "")}. Nothing was created. Tell the user what each issue says and fix it before calling again; the same post fails the same way. adaptlypost_validate_post shows every account's status without creating anything.`;
    case "subscription_required":
      return `AdaptlyPost refused this call (403 subscription_required): ${message}${planLimit} Retrying will not help; the user has to update the workspace subscription.`;
    case "inbox_item_not_found":
      return `AdaptlyPost found no such inbox item (404 inbox_item_not_found): ${message} It was deleted on the platform or belongs to another workspace. Stop; list the inbox again for current ids.`;
    case "inbox_action_unsupported":
      return `AdaptlyPost refused this inbox action (400 inbox_action_unsupported): ${message} The platform or this item does not allow it; the item's capabilities say what does. Stop and tell the user.`;
    case "inbox_reconnect_required":
      return `AdaptlyPost refused this inbox action (403 inbox_reconnect_required): ${message} The account's connection lacks the permission for this channel or its token expired. Tell the user to reconnect the account in AdaptlyPost; do not retry.`;
    case "inbox_reply_invalid":
      return `AdaptlyPost refused the text (400 inbox_reply_invalid): ${message} Nothing was sent. Fix the text with the user and ask them to approve the new version.`;
    case "inbox_messaging_window_closed":
      return `AdaptlyPost refused the message (400 inbox_messaging_window_closed): ${message} Facebook and Instagram take a reply only within 24 hours of the person's last message. Nothing was sent. Stop and tell the user.`;
    case "inbox_rate_limited":
      return `The platform rate limited AdaptlyPost (429 inbox_rate_limited): ${message} Nothing was sent. Wait a while before trying again, and do not loop.`;
    case "inbox_platform_error":
      return `The platform failed (503 inbox_platform_error): ${message} Nothing was confirmed as sent. Try again later, not right away.`;
    default:
      return `AdaptlyPost API ${status}: ${message}`;
  }
}

export type KeyCapabilities = {
  tokenType: string;
  tokenName?: string | null;
  workspace: { id: string; name?: string | null; requiresApproval?: boolean };
  role: { key: string; name: string };
  issuerRole?: string | null;
  permissions: string[];
  can: { draft: boolean; schedule: boolean; publish: boolean };
  summary: string;
  expiresAt?: string | null;
};

const meByToken = new Map<string, KeyCapabilities>();

function isKeyCapabilities(value: unknown): value is KeyCapabilities {
  const me = value as KeyCapabilities | null;
  return (
    typeof me === "object" &&
    me !== null &&
    typeof me.role?.key === "string" &&
    typeof me.role?.name === "string" &&
    typeof me.can?.schedule === "boolean" &&
    typeof me.can?.publish === "boolean"
  );
}

/** What the configured key may do, read from GET /me once per token. Undefined when the lookup fails. */
export async function keyCapabilities(cfg: PluginConfig, signal?: AbortSignal): Promise<KeyCapabilities | undefined> {
  const token = cfg.apiToken ?? "";
  const cached = meByToken.get(token);
  if (cached) return cached;
  let me: unknown;
  try {
    me = await callApi(cfg, "GET", "/me", { signal });
  } catch {
    return undefined;
  }
  if (!isKeyCapabilities(me)) return undefined;
  meByToken.set(token, me);
  return me;
}

const MIME_BY_EXT: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".pdf": "application/pdf",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".srt": "application/x-subrip",
  ".vtt": "text/vtt",
};

const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "video/mp4": ".mp4",
  "video/quicktime": ".mov",
  "application/pdf": ".pdf",
  "application/vnd.ms-powerpoint": ".ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
  "application/msword": ".doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  "application/x-subrip": ".srt",
  "text/vtt": ".vtt",
};

const CAPTION_MIME_TYPES = new Set(["application/x-subrip", "text/vtt"]);

export const SUPPORTED_MIME_TYPES = Object.keys(EXT_BY_MIME);
const FILE_ACCEPT = SUPPORTED_MIME_TYPES.filter((mimeType) => !/^(image|video)\//.test(mimeType)).join(",");

const QUICKTIME_ATOMS = new Set(["moov", "mdat", "wide", "free", "skip"]);

function ascii(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.subarray(start, end));
}

const OLE2_EXTENSIONS = new Set([".doc", ".ppt"]);
const ZIP_EXTENSIONS = new Set([".docx", ".pptx"]);

const UTF8_BOM = "\xef\xbb\xbf";
const SRT_FIRST_CUE = /^\s*\d+\s/;

function sniffCaptionType(bytes: Uint8Array, ext: string): string | undefined {
  const start = ascii(bytes, 0, 12);
  const text = start.startsWith(UTF8_BOM) ? start.slice(UTF8_BOM.length) : start;
  if (text.startsWith("WEBVTT")) return "text/vtt";
  return ext === ".srt" && SRT_FIRST_CUE.test(text) ? "application/x-subrip" : undefined;
}

function sniffMimeType(bytes: Uint8Array, name: string): string | undefined {
  if (bytes.length < 12) return undefined;
  const ext = extname(name).toLowerCase();
  if (ascii(bytes, 0, 5) === "%PDF-") return "application/pdf";
  if (ascii(bytes, 0, 8) === "\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1") {
    return OLE2_EXTENSIONS.has(ext) ? MIME_BY_EXT[ext] : undefined;
  }
  if (ascii(bytes, 0, 4) === "PK\x03\x04") return ZIP_EXTENSIONS.has(ext) ? MIME_BY_EXT[ext] : undefined;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (ascii(bytes, 0, 8) === "\x89PNG\r\n\x1a\n") return "image/png";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return "image/webp";
  if (ascii(bytes, 0, 6) === "GIF87a" || ascii(bytes, 0, 6) === "GIF89a") return "image/gif";
  const box = ascii(bytes, 4, 8);
  if (box === "ftyp") return ascii(bytes, 8, 12) === "qt  " ? "video/quicktime" : "video/mp4";
  if (QUICKTIME_ATOMS.has(box)) return "video/quicktime";
  return sniffCaptionType(bytes, ext);
}

function requireMediaContent(bytes: Uint8Array, source: string, name: string = source): string {
  const mimeType = sniffMimeType(bytes, name);
  if (!mimeType) {
    throw new Error(
      `${source} is not a JPEG, PNG, WebP, GIF, MP4, QuickTime, PDF, PPT, PPTX, DOC, DOCX, SRT or VTT file. Its content was checked, and for Office and SRT files its extension too.`,
    );
  }
  return mimeType;
}

function sizeLimitFor(mimeType: string): number {
  if (mimeType.startsWith("image/")) return MAX_IMAGE_BYTES;
  if (mimeType.startsWith("video/")) return MAX_VIDEO_BYTES;
  if (CAPTION_MIME_TYPES.has(mimeType)) return MAX_CAPTION_BYTES;
  return MAX_DOCUMENT_BYTES;
}

function formatBytes(bytes: number): string {
  return bytes >= MB ? `${(bytes / MB).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

type UploadedMedia = { publicUrl: string; key: string };

async function uploadBuffer(
  cfg: PluginConfig,
  body: Uint8Array<ArrayBuffer>,
  fileName: string,
  mimeType: string,
  signal?: AbortSignal,
): Promise<UploadedMedia> {
  const minted = (await callApi(cfg, "POST", "/upload-urls", {
    body: { files: [{ fileName, mimeType }] },
    signal,
  })) as { urls?: { uploadUrl: string; publicUrl: string; key: string }[] };

  const target = minted.urls?.[0];
  if (!target) throw new Error("AdaptlyPost did not return an upload URL.");
  if (new URL(target.uploadUrl).protocol !== "https:") {
    throw new Error("AdaptlyPost returned a non-HTTPS upload URL, so the upload was not attempted.");
  }

  const put = await fetch(target.uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": mimeType },
    body: new Blob([body], { type: mimeType }),
    redirect: "error",
    signal,
  });
  if (!put.ok) {
    throw new Error(
      `Upload to storage failed (${put.status}). The media is not stored, so create_post would reject it.`,
    );
  }

  return { publicUrl: target.publicUrl, key: target.key };
}

function expandHome(path: string): string {
  return path === "~" || path.startsWith("~/") ? `${homedir()}${path.slice(1)}` : path;
}

function isInside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

async function resolveMediaRoots(cfg: PluginConfig): Promise<string[]> {
  const configured = cfg.mediaDirs ?? [];
  if (!configured.length) {
    throw new Error(
      "Local file uploads are off. Add the folders the agent may upload from to plugins.entries.adaptlypost.config.mediaDirs, or pass a public URL instead.",
    );
  }
  const home = await realpath(homedir()).catch(() => homedir());
  return Promise.all(
    configured.map(async (dir) => {
      const root = await realpath(resolve(expandHome(dir))).catch(() => {
        throw new Error(`Configured media folder does not exist: ${dir}`);
      });
      if (root === parse(root).root || root === home) {
        throw new Error(
          `mediaDirs entry "${dir}" is the filesystem root or the home folder. Point it at a dedicated media folder.`,
        );
      }
      return root;
    }),
  );
}

export type LocalMediaFile = { path: string; size: number };

export async function resolveLocalMedia(cfg: PluginConfig, filePath: string): Promise<LocalMediaFile> {
  const roots = await resolveMediaRoots(cfg);
  const expanded = expandHome(filePath);
  const requested = isAbsolute(expanded) ? resolve(expanded) : resolve(roots[0], expanded);

  const declaredMime = MIME_BY_EXT[extname(requested).toLowerCase()];
  if (!declaredMime) {
    throw new Error(
      `Unsupported media type for "${filePath}". AdaptlyPost accepts .jpg, .jpeg, .png, .webp, .gif, .mp4 and .mov files, and .pdf, .ppt, .pptx, .doc and .docx for LinkedIn documents, and .srt and .vtt for YouTube captions.`,
    );
  }

  const real = await realpath(requested).catch(() => null);
  if (!real) throw new Error(`File not found: ${requested}`);

  const root = roots.find((candidate) => isInside(candidate, real));
  if (!root) {
    throw new Error(
      `${real} is outside the configured media folders (${roots.join(", ")}). Only files inside mediaDirs can be uploaded.`,
    );
  }
  if (relative(root, real).split(sep).some((segment) => segment.startsWith("."))) {
    throw new Error(`${real} is hidden or inside a hidden folder, so it will not be uploaded.`);
  }
  if (MIME_BY_EXT[extname(real).toLowerCase()] === undefined) {
    throw new Error(`${filePath} resolves to ${real}, which is not a supported media file.`);
  }

  const info = await stat(real);
  if (!info.isFile()) throw new Error(`Not a regular file: ${real}`);
  const limit = sizeLimitFor(declaredMime);
  if (info.size > limit) {
    throw new Error(`${real} is ${formatBytes(info.size)}, over the ${formatBytes(limit)} upload limit.`);
  }
  return { path: real, size: info.size };
}

export function describeLocalMedia(file: LocalMediaFile): string {
  return `${file.path} (${formatBytes(file.size)})`;
}

export async function uploadLocalFile(
  cfg: PluginConfig,
  filePath: string,
  signal?: AbortSignal,
): Promise<UploadedMedia> {
  const file = await resolveLocalMedia(cfg, filePath);
  const body = await readFile(file.path);
  const mimeType = requireMediaContent(body, file.path);
  const { name } = parse(file.path);
  return uploadBuffer(cfg, body, `${name}${EXT_BY_MIME[mimeType]}`, mimeType, signal);
}

const BLOCKED_ADDRESSES = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  BLOCKED_ADDRESSES.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 32],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const) {
  BLOCKED_ADDRESSES.addSubnet(network, prefix, "ipv6");
}

function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return true;
  return BLOCKED_ADDRESSES.check(address, family === 6 ? "ipv6" : "ipv4");
}

const BLOCKED_HOST_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa"];

export function parseRemoteUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Not a valid URL: ${raw}`);
  }
  if (url.protocol !== "https:") throw new Error(`Only https:// media URLs are accepted: ${raw}`);
  if (url.username || url.password) throw new Error("Media URLs must not carry credentials.");
  if (url.port && url.port !== "443") throw new Error(`Media URLs must use the standard HTTPS port: ${raw}`);

  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    throw new Error(`Media URLs must point at a public host, not ${host}.`);
  }
  if (isIP(host) && isBlockedAddress(host)) {
    throw new Error(`Media URLs must point at a public address, not ${host}.`);
  }
  return url;
}

export function describeRemoteUrl(url: URL): string {
  return `${url.hostname}${url.pathname}`;
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

function publicOnlyLookup(hostname: string, options: LookupOptions, callback: LookupCallback): void {
  lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "");
    const blocked = addresses.find((entry) => isBlockedAddress(entry.address));
    if (blocked || !addresses.length) {
      return callback(
        Object.assign(new Error(`${hostname} resolves to a private or reserved address, so it was not fetched.`), {
          code: "EADDRNOTAVAIL",
        }),
        "",
      );
    }
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
}

function httpsGet(url: URL, signal: AbortSignal): Promise<IncomingMessage> {
  return new Promise((resolveResponse, reject) => {
    const req = request(
      url,
      { method: "GET", lookup: publicOnlyLookup, signal, headers: { Accept: `image/*,video/*,${FILE_ACCEPT}` } },
      resolveResponse,
    );
    req.on("error", reject);
    req.end();
  });
}

async function readBounded(res: IncomingMessage, source: string): Promise<Buffer<ArrayBuffer>> {
  const declared = Number(res.headers["content-length"]);
  if (declared > MAX_REMOTE_BYTES) {
    res.destroy();
    throw new Error(`${source} is ${formatBytes(declared)}, over the ${formatBytes(MAX_REMOTE_BYTES)} URL download limit.`);
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of res as AsyncIterable<Buffer>) {
    total += chunk.length;
    if (total > MAX_REMOTE_BYTES) {
      res.destroy();
      throw new Error(`${source} is over the ${formatBytes(MAX_REMOTE_BYTES)} URL download limit.`);
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function downloadPublicMedia(sourceUrl: string, signal?: AbortSignal): Promise<{ body: Buffer<ArrayBuffer>; url: URL }> {
  const deadline = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
  let url = parseRemoteUrl(sourceUrl);

  for (let redirects = 0; ; redirects++) {
    const res = await httpsGet(url, combined);
    const status = res.statusCode ?? 0;
    const location = res.headers.location;

    if (status >= 300 && status < 400 && location) {
      res.resume();
      if (redirects >= MAX_REDIRECTS) throw new Error(`${describeRemoteUrl(url)} redirected too many times.`);
      url = parseRemoteUrl(new URL(location, url).toString());
      continue;
    }
    if (status < 200 || status >= 300) {
      res.resume();
      throw new Error(`Failed to download ${describeRemoteUrl(url)}: HTTP ${status}`);
    }
    return { body: await readBounded(res, describeRemoteUrl(url)), url };
  }
}

function fileStemFromUrl(url: URL): string {
  const lastSegment = url.pathname.split("/").pop() ?? "";
  const stem = parse(lastSegment).name.replace(/[^\w.-]+/g, "-").slice(0, 80);
  return stem || "upload";
}

export async function uploadRemoteUrl(
  cfg: PluginConfig,
  sourceUrl: string,
  signal?: AbortSignal,
): Promise<UploadedMedia> {
  const { body, url } = await downloadPublicMedia(sourceUrl, signal);
  const mimeType = requireMediaContent(body, describeRemoteUrl(url), url.pathname);
  if (mimeType.startsWith("image/") && body.length > MAX_IMAGE_BYTES) {
    throw new Error(`${describeRemoteUrl(url)} is over the ${formatBytes(MAX_IMAGE_BYTES)} image limit.`);
  }
  if (CAPTION_MIME_TYPES.has(mimeType) && body.length > MAX_CAPTION_BYTES) {
    throw new Error(`${describeRemoteUrl(url)} is over the ${formatBytes(MAX_CAPTION_BYTES)} caption file limit.`);
  }
  if (mimeType.startsWith("application/") && body.length > MAX_DOCUMENT_BYTES) {
    throw new Error(`${describeRemoteUrl(url)} is over the ${formatBytes(MAX_DOCUMENT_BYTES)} document limit.`);
  }
  return uploadBuffer(cfg, body, `${fileStemFromUrl(url)}${EXT_BY_MIME[mimeType]}`, mimeType, signal);
}
