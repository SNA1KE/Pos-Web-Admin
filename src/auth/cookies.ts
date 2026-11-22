import type { NextResponse } from "next/server";

import { ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE } from "./principal";

/**
 * Cookie policy.
 *
 * Both tokens are httpOnly so JavaScript (and therefore XSS) cannot read them.
 * SameSite=Lax permits ordinary top-level navigation (including the redirect after
 * login) while still blocking cross-site POSTs, which is what a bearer-in-cookie
 * design needs. `secure` is enabled outside development so the tokens are never sent
 * over plaintext transport in production.
 *
 * The refresh cookie is scoped to the auth endpoints; nothing else needs it.
 */

const REFRESH_COOKIE_PATH = "/api/auth";
const ACCESS_COOKIE_PATH = "/";

function isSecure(): boolean {
  return process.env.NODE_ENV === "production";
}

export interface TokenCookies {
  accessToken: string;
  refreshToken: string;
  accessTokenMaxAge: number;
  refreshTokenMaxAge: number;
}

export function setAuthCookies(response: NextResponse, tokens: TokenCookies): NextResponse {
  response.cookies.set({
    name: ACCESS_TOKEN_COOKIE,
    value: tokens.accessToken,
    httpOnly: true,
    sameSite: "lax",
    secure: isSecure(),
    path: ACCESS_COOKIE_PATH,
    maxAge: tokens.accessTokenMaxAge,
  });

  response.cookies.set({
    name: REFRESH_TOKEN_COOKIE,
    value: tokens.refreshToken,
    httpOnly: true,
    sameSite: "lax",
    secure: isSecure(),
    path: REFRESH_COOKIE_PATH,
    maxAge: tokens.refreshTokenMaxAge,
  });

  return response;
}

export function clearAuthCookies(response: NextResponse): NextResponse {
  for (const [name, path] of [
    [ACCESS_TOKEN_COOKIE, ACCESS_COOKIE_PATH],
    [REFRESH_TOKEN_COOKIE, REFRESH_COOKIE_PATH],
  ] as const) {
    response.cookies.set({
      name,
      value: "",
      httpOnly: true,
      sameSite: "lax",
      secure: isSecure(),
      path,
      maxAge: 0,
    });
  }

  return response;
}
