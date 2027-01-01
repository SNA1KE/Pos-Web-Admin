import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { colorProblem, colorTheme, DEFAULT_COLORS, parseColors } from "../../src/company/colors";
import { getCompanyColors, setCompanyColors } from "../../src/company/service";
import { closePool } from "../../src/db/client";
import { enrollDevice } from "../../src/devices/service";
import { hashDeviceToken } from "../../src/devices/tokens";
import { getDeviceCheckoutConfig } from "../../src/sales/service";
import {
  createOwnerPool,
  hasDatabaseConfig,
  seedBaseline,
  SESSION_A,
  SESSION_B,
  STORE_A,
  TENANT_A,
  USER_A,
} from "./helpers";

const PURPLE = { main: "#5b21b6", background: "#ffffff", text: "#111111" };

describe("company colour rules", () => {
  it("accepts only three #rrggbb colours", () => {
    expect(parseColors({ ...PURPLE, main: "#5B21B6" })).toEqual(PURPLE);
    expect(parseColors({ ...PURPLE, main: "red" })).toBeNull();
    expect(parseColors({ ...PURPLE, main: "#fff;}" })).toBeNull();
    expect(parseColors({ main: "#5b21b6" })).toBeNull();
    expect(parseColors(null)).toBeNull();
  });

  it("warns about colours that are hard to read", () => {
    expect(colorProblem(DEFAULT_COLORS)).toBeNull();
    expect(colorProblem(PURPLE)).toBeNull();
    expect(colorProblem({ ...PURPLE, text: "#eeeeee" })).toMatch(/text/);
    expect(colorProblem({ ...PURPLE, main: "#fefefe" })).toMatch(/main/);
  });

  it("picks dark or light and readable words on the main colour", () => {
    expect(colorTheme(DEFAULT_COLORS).className).toContain("dark");
    expect(colorTheme(PURPLE).className).not.toContain("dark");
    expect(colorTheme(DEFAULT_COLORS).style).toMatchObject({ "--company-on-main": "#000000" });
    expect(colorTheme(PURPLE).style).toMatchObject({ "--company-on-main": "#ffffff" });
  });
});

describe.skipIf(!hasDatabaseConfig)("company colours in the database (0025)", () => {
  let owner: Pool;
  beforeAll(() => {
    owner = createOwnerPool();
  });
  beforeEach(async () => {
    await seedBaseline(owner);
  });
  afterAll(async () => {
    await owner.end();
    await closePool();
  });

  it("the owner changes only their own company, and can go back to the default", async () => {
    await setCompanyColors(SESSION_A, PURPLE);
    expect(await getCompanyColors(SESSION_A)).toEqual(PURPLE);
    expect(await getCompanyColors(SESSION_B)).toEqual(DEFAULT_COLORS);
    await setCompanyColors(SESSION_A, null);
    expect(await getCompanyColors(SESSION_A)).toEqual(DEFAULT_COLORS);
  });

  it("tills receive the chosen colours, and null for the default", async () => {
    const { token } = await enrollDevice(SESSION_A, { name: "Till", storeId: STORE_A });
    const colors = async () => (await getDeviceCheckoutConfig(hashDeviceToken(token))).colors;
    await setCompanyColors(SESSION_A, DEFAULT_COLORS);
    expect(await colors()).toBeNull();
    await setCompanyColors(SESSION_A, PURPLE);
    expect(await colors()).toEqual(PURPLE);
  });

  it("the database refuses a manager and a bad colour", async () => {
    await expect(setCompanyColors(SESSION_A, { ...PURPLE, main: "red" })).rejects.toThrow();
    await owner.query(
      "UPDATE auth.memberships SET role = 'manager' WHERE tenant_id = $1 AND user_id = $2",
      [TENANT_A, USER_A],
    );
    await expect(setCompanyColors(SESSION_A, PURPLE)).rejects.toThrow();
    expect(await getCompanyColors(SESSION_A)).toEqual(DEFAULT_COLORS);
  });
});
