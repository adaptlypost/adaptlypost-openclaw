import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { API_BASE_URL } from "../dist/api.js";
import { CREATE_POST_TOOL, describeApproval } from "../dist/approvals.js";

const realFetch = globalThis.fetch;
let tokenCount = 0;

function contributorMe(workspace) {
  return {
    tokenType: "api_token",
    workspace,
    role: { key: "contributor", name: "Contributor" },
    issuerRole: "contributor",
    permissions: ["posts.read", "posts.draft"],
    can: { draft: true, schedule: false, publish: false },
    summary: "Drafts only",
  };
}

function serveApi(me) {
  const responses = {
    "/me": me,
    "/social-accounts": {
      accounts: [
        {
          id: "li-1",
          platform: "LINKEDIN",
          username: "acme",
          status: "active",
        },
        {
          id: "dc-1",
          platform: "DISCORD",
          displayName: "#releases",
          username: "Kawa Studio",
          status: "active",
        },
      ],
    },
  };
  globalThis.fetch = async (url) => {
    const body = responses[String(url).slice(API_BASE_URL.length)];
    return new Response(JSON.stringify(body ?? {}), {
      status: body ? 200 : 404,
    });
  };
  tokenCount += 1;
  return { apiToken: `adaptly_test_${tokenCount}` };
}

const scheduled = {
  mode: "SCHEDULE",
  scheduledAt: "2030-01-01T10:00:00.000Z",
  platforms: ["LINKEDIN"],
  linkedinConnectionIds: ["li-1"],
  text: "Hello",
};

describe("a Contributor key scheduling a post", () => {
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("sends it for approval, with no draft fallback, when the workspace requires approval", async () => {
    const cfg = serveApi(contributorMe({ id: "ws-1", requiresApproval: true }));

    const request = await describeApproval(cfg, CREATE_POST_TOOL, scheduled);

    assert.equal(request?.fallback, undefined);
    assert.match(request?.description ?? "", /requires approval/);
  });

  for (const [label, workspace] of [
    ["does not require approval", { id: "ws-1", requiresApproval: false }],
    ["comes from an API without requiresApproval", { id: "ws-1" }],
  ]) {
    it(`falls back to a draft when the workspace ${label}`, async () => {
      const cfg = serveApi(contributorMe(workspace));

      const request = await describeApproval(cfg, CREATE_POST_TOOL, scheduled);

      assert.equal(request?.fallback, "draft");
    });
  }

  it("refuses a recurring post before the prompt when the workspace requires approval", async () => {
    const cfg = serveApi(contributorMe({ id: "ws-1", requiresApproval: true }));

    await assert.rejects(
      describeApproval(cfg, CREATE_POST_TOOL, {
        ...scheduled,
        recurrence: { frequency: "DAILY" },
      }),
      /refuses a recurring post/,
    );
  });
});

describe("a post to a Discord channel", () => {
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("names the channel in the approval prompt", async () => {
    const cfg = serveApi(contributorMe({ id: "ws-1", requiresApproval: true }));

    const request = await describeApproval(cfg, CREATE_POST_TOOL, {
      ...scheduled,
      platforms: ["DISCORD"],
      linkedinConnectionIds: undefined,
      discordConnectionIds: ["dc-1"],
    });

    assert.match(request?.description ?? "", /Discord.*(#releases|Kawa Studio)/);
  });
});
