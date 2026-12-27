import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MERCH_SHOP_URLS } from "./league-config";
import { getTeamJersey } from "./team-jerseys";

const roster = (...names: string[]) => names.map((name) => ({ name }));
const team = (...names: string[]) => ({ id: "fixture-team", roster: roster(...names) });

// The twelve production Team ids of the US league's Season 2, by group.
const GROUP_A = [
  "cmvolxzl8007464qyut96k9r5",
  "cmvip8vw000c4rw22bf1edzcs",
  "cmviip4h4000prw22r26xsbkp",
  "cmvhh7al0004nd489gnq9lfg4",
  "cmvhfmpul003sd489vqbz70lu",
  "cmvpy0ejo0052bl0c5wjvee45",
];
const GROUP_B = [
  "cmvmx8f0400secz1ty2w20rml",
  "cmvl5tvno00f8hshges8c8r00",
  "cmviy31gw00kyrw22qbpziq18",
  "cmvhften30041d4892asku0px",
  "cmvhaas45002cd489e2z2j1q1",
  "cmvh95h4q001jd489obr574lh",
];

// The eight production Team ids of the Europe league's Season 1, and each
// one's picture folder.
const EUROPE = {
  cmwzcz9k2000311dfwz8j6twq: "jendex",
  cmwtudqhg0009vfabnu9ybpl1: "kouraggs-team",
  cmwcpv1w4000dldlut0dhku1p: "cyber-kappa",
  cmx4kdedi005711dfq54fmbq4: "team-vortex",
  cmwtbarub0015i21jyf1kvo7z: "st4lk3rs-team",
  cmw8296kp0002w4wo8hvytp2h: "void-vanguards",
  cmw83jp8g000ew4wo5bbvndzf: "tavern-brawlers",
  cmwcpunxl0004ldlulpa4bpwm: "landodger",
};
const VOID_VANGUARDS = "cmw8296kp0002w4wo8hvytp2h";

/** A served jersey picture: a 600 × 600 transparent WebP, small enough for
 *  six on one page. */
function expectWebPicture(image: string) {
  const file = path.join(__dirname, "..", "..", "public", ...image.split("?")[0].split("/"));
  expect(existsSync(file), image).toBe(true);
  const bytes = readFileSync(file);
  expect(bytes.subarray(0, 4).toString("latin1"), image).toBe("RIFF");
  expect(bytes.subarray(8, 12).toString("latin1"), image).toBe("WEBP");
  // An extended (transparent) WebP stores width - 1 and height - 1.
  expect(bytes.subarray(12, 16).toString("latin1"), image).toBe("VP8X");
  expect(bytes.readUIntLE(24, 3) + 1, image).toBe(600);
  expect(bytes.readUIntLE(27, 3) + 1, image).toBe(600);
  expect(statSync(file).size, image).toBeLessThan(120 * 1024);
}

// Heart Made of Steel as its shop spells the five players.
const HEART_MADE_OF_STEEL = team(
  "Chande.4Norman",
  "SUEZO",
  "Alexkrillex",
  "USDanny.ttv",
  "GrapeSlice",
);

describe("getTeamJersey", () => {
  it("finds a set by its production team id, whatever the name or roster", () => {
    expect(
      getTeamJersey(
        { id: "cmviy31gw00kyrw22qbpziq18", roster: roster("Anyone", "Else") },
        "us",
      )?.teamName,
    ).toBe("PPD");
    expect(
      getTeamJersey({ id: "cmvl5tvno00f8hshges8c8r00", roster: [] }, "us")
        ?.teamName,
    ).toBe("Bad Boys of Dota");
  });

  it("gives every Season 2 team five jerseys in its own group's shop", () => {
    const urls = new Set<string>();
    for (const [group, ids] of [["A", GROUP_A], ["B", GROUP_B]] as const) {
      for (const id of ids) {
        const jersey = getTeamJersey({ id, roster: [] }, "us");
        expect(jersey?.shop, id).toBe(group);
        expect(jersey?.shopLabel).toBe(`Group ${group} jerseys`);
        expect(jersey?.shopUrl).toBe(MERCH_SHOP_URLS[group]);
        expect(jersey?.products.map((product) => product.position)).toEqual([
          1, 2, 3, 4, 5,
        ]);
        for (const product of jersey!.products) {
          expect(product.url.startsWith(`${MERCH_SHOP_URLS[group]}products/`)).toBe(true);
          expect(product.url).toMatch(/-ggd2l-season-2-jersey$/);
          urls.add(product.url);
        }
      }
    }
    // Sixty products, none linked twice.
    expect(urls.size).toBe(60);
  });

  it("builds a product's address from its team, player and position", () => {
    const jersey = getTeamJersey({ id: "cmvhften30041d4892asku0px", roster: [] }, "us");
    expect(jersey?.products[2]).toEqual({
      player: "is_o",
      position: 3,
      url: "https://ggd2l-group-b-shop.fourthwall.com/products/duality-gaming-is-o-position-3-ggd2l-season-2-jersey",
      backImage: "/merch/season-2/duality-gaming/3.webp",
    });
  });

  it("keeps the one address the shop never renamed", () => {
    const jersey = getTeamJersey({ id: "cmvpy0ejo0052bl0c5wjvee45", roster: [] }, "us");
    expect(jersey?.products[4]).toEqual({
      player: "charliehorse",
      position: 5,
      url: "https://ggd2l-shop.fourthwall.com/products/charliehorses-team-ggd2l-season-2-jersey",
      backImage: "/merch/season-2/first-blood/5.webp",
    });
  });

  it("names a listing's current player at the address it was created with", () => {
    // Read from the shop on 2026-12-06: moon and Bóbr Kurwa swapped positions,
    // ANI took Coplice's jersey, and each address stayed as it was.
    const rejects = getTeamJersey({ id: "cmvhh7al0004nd489gnq9lfg4", roster: [] }, "us");
    expect(
      rejects?.products.map(({ player, position, url }) => [
        player,
        position,
        url.replace(`${MERCH_SHOP_URLS.A}products/`, ""),
      ]),
    ).toEqual([
      ["Winkx", 1, "ld2l-rejects-winkx-position-1-ggd2l-season-2-jersey"],
      ["moon", 2, "ld2l-rejects-jbay7-position-3-ggd2l-season-2-jersey"],
      ["Bóbr Kurwa", 3, "ld2l-rejects-bobr-kurwa-position-2-ggd2l-season-2-jersey"],
      ["Slashely", 4, "ld2l-rejects-slashely-position-4-ggd2l-season-2-jersey"],
      ["ANI", 5, "ld2l-rejects-coplice-position-5-ggd2l-season-2-jersey"],
    ]);
  });

  it("serves a front and five backs for every set, each a web-sized square", () => {
    const files = new Set<string>();
    for (const id of [...GROUP_A, ...GROUP_B]) {
      const jersey = getTeamJersey({ id, roster: [] }, "us")!;
      const team = path.posix.dirname(jersey.frontImage);
      expect(jersey.frontImage).toMatch(/^\/merch\/season-2\/[a-z0-9-]+\/front\.webp$/);
      for (const product of jersey.products) {
        expect(product.backImage).toBe(`${team}/${product.position}.webp`);
      }
      for (const image of [jersey.frontImage, ...jersey.products.map((p) => p.backImage)]) {
        expectWebPicture(image);
        files.add(image);
      }
    }
    // Twelve fronts and sixty backs, none shared between teams.
    expect(files.size).toBe(72);
  });

  it("finds a set by the players it was made for, whatever the team is called", () => {
    const jersey = getTeamJersey(HEART_MADE_OF_STEEL, "us");
    expect(jersey?.teamName).toBe("Heart Made of Steel");
    expect(jersey?.products).toHaveLength(5);
  });

  it("keeps the set through a couple of roster changes or Steam renames", () => {
    expect(
      getTeamJersey(
        team("Chande.4Norman", "  usdanny.TTV ", "suezo", "New Signing", "Renamed Player"),
        "us",
      )?.teamName,
    ).toBe("Heart Made of Steel");
  });

  it("ignores case and accents in a persona", () => {
    expect(
      getTeamJersey(team("winkx", "Bobr Kurwa", "MOON", "Someone", "Else"), "us")
        ?.teamName,
    ).toBe("LD2L Rejects");
  });

  it("needs a majority of the set's players on the roster", () => {
    expect(
      getTeamJersey(team("Chande.4Norman", "SUEZO", "Stranger", "Other", "Third"), "us"),
    ).toBeNull();
    expect(getTeamJersey(team(), "us")).toBeNull();
  });

  it("never matches on a team name, even the jersey's own", () => {
    expect(getTeamJersey(team("Heart Made of Steel", "PPD"), "us")).toBeNull();
  });

  it("gives every Europe team its players' jerseys in Europe's one shop", () => {
    const urls = new Set<string>();
    const files = new Set<string>();
    for (const [id, slug] of Object.entries(EUROPE)) {
      const jersey = getTeamJersey({ id, roster: [] }, "eu")!;
      expect(jersey.shop, id).toBe("EU");
      expect(jersey.shopLabel).toBe("Season 1 jerseys");
      expect(jersey.shopUrl).toBe(MERCH_SHOP_URLS.EU);
      // Void Vanguards signed no position 4.
      expect(jersey.products.map((product) => product.position), id).toEqual(
        id === VOID_VANGUARDS ? [1, 2, 3, 5] : [1, 2, 3, 4, 5],
      );
      expect(jersey.frontImage).toBe(`/merch/europe-season-1/${slug}/front.webp?v=2`);
      files.add(jersey.frontImage);
      for (const product of jersey.products) {
        expect(product.backImage).toBe(`/merch/europe-season-1/${slug}/${product.position}.webp?v=2`);
        expect(product.url.startsWith(`${MERCH_SHOP_URLS.EU}products/${slug}-`)).toBe(true);
        expect(product.url).toMatch(new RegExp(`-${product.position}-[a-z-]+$`));
        urls.add(product.url);
        files.add(product.backImage);
      }
    }
    // 39 products and backs, and eight fronts.
    expect(urls.size).toBe(39);
    expect(files.size).toBe(47);
    for (const file of files) expectWebPicture(file);
  });

  it("builds a Europe product's address from its team, player, position and design", () => {
    const jersey = getTeamJersey({ id: VOID_VANGUARDS, roster: [] }, "eu");
    expect(jersey?.products[3]).toEqual({
      player: "༒☬Ov3rK!LLed☬༒",
      position: 5,
      url: "https://ggd2l-europe-shop.fourthwall.com/products/void-vanguards-ov3rk-lled-5-woodgrain",
      backImage: "/merch/europe-season-1/void-vanguards/5.webp?v=2",
    });
  });

  it("never shows one league's set in the other", () => {
    expect(getTeamJersey(HEART_MADE_OF_STEEL, "eu")).toBeNull();
    expect(getTeamJersey({ id: GROUP_A[0], roster: [] }, "eu")).toBeNull();
    expect(getTeamJersey({ id: VOID_VANGUARDS, roster: [] }, "us")).toBeNull();
    const jendex = team("Mr.C", "WasKO", "Sicario", "Potatolove", "Someone");
    expect(getTeamJersey(jendex, "eu")?.teamName).toBe("Jendex");
    expect(getTeamJersey(jendex, "us")).toBeNull();
  });
});
