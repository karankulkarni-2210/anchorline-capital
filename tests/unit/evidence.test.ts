import { describe, it, expect } from "vitest";
import { genericUrl, resolveOriginal, toPassages, articleText } from "../../src/feeds/evidence.ts";
import { newsRoute } from "../../src/strategy/route.ts";

const html = (body: string, head = "") => `<html><head>${head}<title>T</title></head><body><nav>Home | Markets</nav><article>${body}</article><footer>© Wire</footer></body></html>`;
const serve = (pages: Record<string, { status?: number; body?: string; location?: string }>) => (async (url: any) => {
  const p = pages[String(url)]; if (!p) throw new Error("unexpected fetch " + url);
  return new Response(p.body ?? "", { status: p.status ?? 200, headers: p.location ? { location: p.location } : {} });
}) as typeof fetch;
const REL = "https://www.businesswire.com/news/home/20261216005123/en/National-Beverage-Corp-Announces-Partnership";
const BODY = "National Beverage Corp. (FIZZ) today raised its fiscal 2027 revenue guidance to $1.30 billion from $1.20 billion. The company does not expect margin pressure.";

describe("original-document verification (injected faults)", () => {
  it("rejects homepages, categories, listings, search and SEC non-documents; accepts specific documents", () => {
    expect(genericUrl("https://www.businesswire.com/newsroom/industry/retail/food-beverage")).toBe("category_or_listing");
    expect(genericUrl("https://www.businesswire.com/")).toBe("homepage");
    expect(genericUrl("https://www.prnewswire.com/news-releases/")).toBe("section_page");
    expect(genericUrl("https://www.benzinga.com/search?q=box")).toBe("search_page");
    expect(genericUrl("https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany")).toBe("sec_not_a_filing_document");
    expect(genericUrl("https://www.sec.gov/Archives/edgar/data/1372612/000137261226000041/ex99-1.htm")).toBeNull();
    expect(genericUrl(REL)).toBeNull();
  });
  it("fault 1: a category page (direct, via redirect, or via canonical) is GENERIC LINK, never verified", async () => {
    const cat = "https://www.businesswire.com/newsroom/industry/retail/food-beverage";
    expect((await resolveOriginal(cat, "FIZZ", "National Beverage Corp", "ua", serve({}))).status).toBe("generic_link");
    const viaRedirect = await resolveOriginal(REL, "FIZZ", "National Beverage Corp", "ua", serve({ [REL]: { status: 301, location: cat } }));
    expect([viaRedirect.status, viaRedirect.reason]).toEqual(["generic_link", "redirect_to_category_or_listing"]);
    const viaCanonical = await resolveOriginal(REL, "FIZZ", "National Beverage Corp", "ua", serve({ [REL]: { body: html(BODY, `<link rel="canonical" href="${cat}">`) } }));
    expect(viaCanonical.status).toBe("generic_link");
  });
  it("checker #3: a one-letter ticker read as an ordinary word does not name the issuer", async () => {
    const page = html("A new plant opens today. A spokesperson said output will rise.");
    expect((await resolveOriginal(REL, "A", "Agilent Technologies, Inc. Common Stock", "ua", serve({ [REL]: { body: page } }))).status).toBe("content_mismatch");
    const named = html("Agilent Technologies (NYSE: A) raised its full-year guidance.");
    expect((await resolveOriginal(REL, "A", "Agilent Technologies, Inc. Common Stock", "ua", serve({ [REL]: { body: named } }))).status).toBe("verified_release");
  });
  it("fault 5: a document that does not name the issuer is CONTENT MISMATCH", async () => {
    const d = await resolveOriginal(REL, "BOX", "Box, Inc. Class A Common Stock", "ua", serve({ [REL]: { body: html(BODY) } }));
    expect(d.status).toBe("content_mismatch");
  });
  it("soft 404, consent wall and HTTP errors are UNAVAILABLE; an off-allowlist redirect is UNVERIFIED", async () => {
    expect((await resolveOriginal(REL, "FIZZ", "National Beverage Corp", "ua", serve({ [REL]: { body: html("Page not found. Try search.") } }))).status).toBe("unavailable");
    expect((await resolveOriginal(REL, "FIZZ", "National Beverage Corp", "ua", serve({ [REL]: { body: html("Verify you are human to continue.") } }))).status).toBe("unavailable");
    expect((await resolveOriginal(REL, "FIZZ", "National Beverage Corp", "ua", serve({ [REL]: { status: 404 } }))).reason).toBe("http_404");
    expect((await resolveOriginal(REL, "FIZZ", "National Beverage Corp", "ua", serve({ [REL]: { status: 302, location: "https://evil.example/x-y-z-w" } }))).status).toBe("unverified");
  });
  it("a wire release naming the issuer is VERIFIED ISSUER RELEASE with hash and passages; boilerplate is removed", async () => {
    const d = await resolveOriginal(REL, "FIZZ", "National Beverage Corp", "ua", serve({ [REL]: { body: html(BODY.replace("$", "&#36;")) } }));
    expect(d.status).toBe("verified_release"); expect(d.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(d.passages.map((p) => p.text).join(" ")).toBe(BODY);
    expect(articleText(html(BODY))).not.toMatch(/Home \| Markets|© Wire/);
  });
});

describe("passage-grounded routing (injected faults)", () => {
  const P = toPassages(BODY);
  const ok = { eventId: "1", verdict: "candidate" as const, issuerId: "FIZZ", category: "guidance" as const, direction: "positive" as const, materialEvent: true, passageIds: ["P001"],
    quote: "raised its fiscal 2027 revenue guidance to $1.30 billion from $1.20 billion", mechanism: "m", invalidation: "i", uncertainty: "u", reasonCode: "r" };
  it("baseline: cited passage holds the quote → proceed, evidence is the document's passage", () => {
    const r = newsRoute(ok, "FIZZ", P); expect(r.route).toBe("proceed"); expect(r.evidence[0].text).toContain(ok.quote);
  });
  it("fault 2: an altered quotation is vetoed", () => expect(newsRoute({ ...ok, quote: "raised its fiscal 2027 revenue guidance to $1.35 billion" }, "FIZZ", P).route).toBe("veto"));
  it("fault 3: million instead of billion is vetoed", () => expect(newsRoute({ ...ok, quote: "guidance to $1.30 million from $1.20 million" }, "FIZZ", P).route).toBe("veto"));
  it("fault 4: dropping a negation is vetoed", () => expect(newsRoute({ ...ok, quote: "The company does expect margin pressure" }, "FIZZ", P).route).toBe("veto"));
  it("checker #2: a two-character quote is not evidence", () => expect(newsRoute({ ...ok, quote: "up" }, "FIZZ", P).route).toBe("veto"));
  it("fault 5b: wrong issuer and an invented passage ID are rejected", () => {
    expect(newsRoute({ ...ok, issuerId: "FIZ" }, "FIZZ", P).route).toBe("skip");
    expect(newsRoute({ ...ok, passageIds: ["P099"] }, "FIZZ", P).reason).toBe("passage_not_in_document");
    expect(newsRoute({ ...ok, passageIds: [] }, "FIZZ", P).route).toBe("veto");
  });
});

describe("grounding normalization (16 Dec production false vetoes NGVT, ABM; CRTO stays vetoed)", async () => {
  const { grounded } = await import("../../src/ai/schemas.ts");
  const { htmlToText } = await import("../../src/feeds/verify.ts");
  it("curly quotes and bullets in the model quote match the decoded document", () => {
    const doc = htmlToText("Ingevity Corporation (NYSE: NGVT) today announced that it has entered into a definitive agreement to sell its Advanced Polymer Technologies (&#x201c;APT&#x201d;) segment for $170 million in cash.");
    expect(grounded("to sell its Advanced Polymer Technologies (“APT”) segment for $170 million in cash", doc)).toBe(true);
    const abm = htmlToText("including organic growth of 4.1% and acquisition-related growth of 1.7% &#x2022; Net income increased 90% to $66.1 million");
    expect(grounded("acquisition-related growth of 1.7% • Net income increased 90% to $66.1 million", abm)).toBe(true);
  });
  it("a changed number is still not grounded (CRTO: $1.5 billion vs $1.2 billion)", () => {
    const doc = htmlToText("binding offer to acquire Criteo for $27.50 per share in cash, representing approximately $1.2 billion, net of cash");
    expect(grounded("representing an equity value of approximately $1.5 billion", doc)).toBe(false);
    expect(grounded("approximately $1.5 billion", doc)).toBe(false);
  });
});
