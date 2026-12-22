// @vitest-environment node — headless suite: no DOM access, so it skips the jsdom set-up cost.
import { describe, expect, it } from "vitest";
import { adminGate } from "../../server/admin";
import { ADMIN_STRINGS } from "../../server/admin-i18n";
import { renderAdminHtml } from "../../server/admin-html";
import { renderLoginHtml } from "../../server/login-html";
import type { HandlerContext, ServerRequest } from "../../server/handler";
import type { OidcVerifier } from "../../server/oidc";

const BASE = "/api/v1/bluepencil";
const REDIRECT = "https://hub.example/bluepencil/api/admin/login";
const ADMIN = "admin" + "-fixture";

function verifier(
  roles: string[] = ["bp-admin"],
  overrides: Partial<OidcVerifier> = {},
): OidcVerifier {
  return {
    verify(token, required) {
      if (token !== "good-token") {
        return { ok: false, reason: "bad-signature", roles: [] };
      }
      if (required === "write" && !roles.some((role) => role === "bp-admin" || role === "bp-reviewer")) {
        return { ok: false, reason: "insufficient-role", roles };
      }
      return { ok: true, subject: "user-1", roles };
    },
    refresh: async () => undefined,
    close: () => undefined,
    jwksUrl: "https://idp.example/jwks",
    issuer: "https://idp.example",
    audience: "bluepencil-client",
    adminRole: "bp-admin",
    redirectUri: REDIRECT,
    ...overrides,
  };
}

function context(overrides: Partial<HandlerContext> = {}): HandlerContext {
  return {
    store: { notes: [] },
    base: BASE,
    environment: "dev",
    adminSecret: ADMIN,
    oidc: verifier(),
    ...overrides,
  } as HandlerContext;
}

function request(
  path: string,
  headers: Record<string, string> = {},
  method = "GET",
): ServerRequest {
  return { method, url: `${BASE}${path}`, headers };
}

describe("OIDC operator login", () => {
  it("renders a PKCE login page and an admin-page link", () => {
    const login = renderLoginHtml(ADMIN_STRINGS.en, {
      issuer: "https://idp.example",
      clientId: "bluepencil-client",
      redirectUri: REDIRECT,
      returnTo: `${BASE}/admin`,
    });
    expect(login).toContain("id=\"oidc-start\"");
    expect(login).toContain("code_challenge_method");
    expect(login).toContain("S256");
    expect(login).toContain("bluepencil-client");
    expect(login).toContain(REDIRECT);
    expect(login).not.toContain("x-bluepencil-admin");

    const withLink = renderAdminHtml(ADMIN_STRINGS.en, { oidcLoginHref: `${BASE}/admin/login` });
    expect(withLink).toContain("id=\"oidc-login\"");
    expect(withLink).toContain(`${BASE}/admin/login`);
    expect(renderAdminHtml(ADMIN_STRINGS.en)).not.toContain("id=\"oidc-login\"");
    for (const html of [login, withLink]) {
      expect(html).toContain("bp_oidc_token");
      expect(html).toContain("bp_oidc_expires");
      expect(html).not.toContain("bluepencil-oidc-token");
    }
  });

  it("[#172] refuses to start PKCE without a secure context, in both languages", () => {
    for (const strings of [ADMIN_STRINGS.en, ADMIN_STRINGS.de]) {
      const login = renderLoginHtml(strings, {
        issuer: "https://idp.example",
        clientId: "bluepencil-client",
        redirectUri: REDIRECT,
        returnTo: `${BASE}/admin`,
      });
      // The guard exists, asks the platform, and runs before the challenge is ever computed.
      expect(login).toContain("isSecureContext");
      expect(login).toContain("requireSecureContext()");
      expect(login).toContain(strings.oidcInsecureContext);
      expect(login).not.toContain("`crypto.subtle`");
      // Order: the on-load guard is registered before the token shortcut can redirect anywhere.
      expect(login.indexOf("if (!requireSecureContext()) return;")).toBeLessThan(
        login.lastIndexOf("location.replace(CONFIG.returnTo)"),
      );
    }
  });

  it("accepts an admin bearer, refuses a reviewer bearer and a missing credential", () => {
    const admin = adminGate(request("/admin/status", { authorization: "Bearer good-token" }), context());
    expect(admin.kind).toBe("route");

    const reviewer = adminGate(
      request("/admin/status", { authorization: "Bearer good-token" }),
      context({ oidc: verifier(["bp-reviewer"]) }),
    );
    expect(reviewer.kind).toBe("response");
    if (reviewer.kind === "response") expect(reviewer.response.status).toBe(403);

    const missing = adminGate(request("/admin/status"), context());
    expect(missing.kind).toBe("response");
    if (missing.kind === "response") expect(missing.response.status).toBe(401);
  });

  it("serves the login page only with a complete browser configuration", () => {
    const page = adminGate(request("/admin/login"), context());
    expect(page.kind).toBe("response");
    if (page.kind === "response") {
      expect(page.response.status).toBe(200);
      expect(page.response.body).toContain("id=\"oidc-start\"");
    }

    const incomplete = adminGate(
      request("/admin/login"),
      context({ oidc: verifier([], { redirectUri: undefined }) }),
    );
    expect(incomplete.kind).toBe("response");
    if (incomplete.kind === "response") expect(incomplete.response.status).toBe(404);
  });
});
