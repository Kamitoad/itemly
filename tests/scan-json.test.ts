import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenAICompatibleExtractor } from "../server/extraction.js";
import { classifyScan } from "../shared/automatic-scan.js";
import { createUuid } from "../shared/receipt.js";
import { parsePastedReceiptJson } from "../shared/receipt-import.js";
import { extractReceipt } from "../src/api.js";

vi.mock("../src/native/api.js", () => ({}));
afterEach(() => vi.unstubAllGlobals());

const classify = (content: string) => classifyScan({ kind: "content", content });
const extractor = new OpenAICompatibleExtractor("fixture", "test", "https://provider.invalid");
const extract = () => extractor.extract(Buffer.from("test"), "image/png");

describe("automatic JSON member names (#53 V1–V4)", () => {
  it.each([
    '{"totalMinor":400,"totalMinor":399}',
    '{"totalMinor":399,"totalMinor":400}',
    '{"totalMinor":0,"totalMinor":0}',
    '{"totalMinor":400,"total\\u004dinor":399}',
    '{"totalMinor":399,"fieldSources":{"totalMinor":"estimated","totalMinor":"extracted"}}',
    '{"totalMinor":399,"fieldSources":{"totalMinor":"extracted","totalMinor":"estimated"}}',
    '{"items":[{"rawName":"A","rawName":"B","lineTotalMinor":399}]}',
    '{"totalMinor":399,"adjustments":[{"type":"fee","amountMinor":20,"amountMinor":1}]}',
    '{"totalMinor":399,"extra":[[{"":1,"":2}]]}',
    '{"totalMinor":399,"extra":{"a\\\\b":1,"a\\u005cb":2}}',
    '{"totalMinor":399,"extra":{"a\\"b":1,"a\\u0022b":2}}'
  ])("rejects the entire model result for duplicate keys in %s", (content) => {
    expect(classify(content)).toEqual({ kind: "invalid", retryCandidate: true });
  });

  it.each(["refused", "unreadable"])("preserves %s before and after other keys without a retry", (status) => {
    const stop = '"st\\u0061tus":"' + status + '"';
    const other = '"status":"ok","totalMinor":399';
    for (const content of [
      "{" + stop + "," + other + "}",
      "{" + other + "," + stop + "}",
      '{"status":" ' + status.toUpperCase() + ' ","status":"ok"}',
      '{"totalMinor":400,"totalMinor":399,' + stop + "}",
      "{" + stop + ',"items":['
    ]) {
      expect(classify(content)).toEqual({ kind: status, retryCandidate: false });
    }
  });

  it("prefers refusal when both stop reasons occur", () => {
    for (const content of ['{"status":"refused","status":"unreadable"}', '{"status":"unreadable","status":"refused"}']) {
      expect(classify(content)).toEqual({ kind: "refused", retryCandidate: false });
    }
  });

  it("decodes escaped stop values and ignores nested status fields", () => {
    expect(classify('{"status" : "refu\\u0073ed", "status":null}')).toEqual({ kind: "refused", retryCandidate: false });
    expect(classify('{"status":{"status":"unreadable"},"totalMinor":399}')).toMatchObject({ kind: "review" });
  });

  it("keeps separate objects independent and treats JSON-looking receipt text as data", () => {
    const data = { totalMinor: 399, items: [
      { rawName: 'A \\" } , "status":"refused", "a":1, "a":2', lineTotalMinor: 100 },
      { rawName: 'B [ { "status": "unreadable" } ] \\', lineTotalMinor: 299 }
    ], extra: { status: "unreadable", totalMinor: 1 } };
    expect(classify(JSON.stringify(data, null, 2))).toMatchObject({ kind: "review", rawResult: data });
    expect(classify('{"totalMinor":399,"extra":{"status":"ok","status":"refused"}}'))
      .toEqual({ kind: "invalid", retryCandidate: true });
  });

  it("keeps the separate clipboard parser and its valid repairs", () => {
    const text = '{&#x20;"items":\\[{"rawName":"A"},{"rawName":"B"}\\]}';
    expect(parsePastedReceiptJson(text).draft.items.map((item) => item.rawName)).toEqual(["A", "B"]);
    expect(classify(text)).toEqual({ kind: "malformed", retryCandidate: true });
  });

  it.each([
    ['{"totalMinor":400,"totalMinor":399}', "invalid", true],
    ['{"status":"refused","status":"ok","totalMinor":399}', "refused", false],
    ['{"status":"unreadable","totalMinor":399,"totalMinor":0}', "unreadable", false]
  ] as const)("makes one fake request for %s and never returns a draft", async (content, kind, retryCandidate) => {
    const request = vi.fn(async () => Response.json({ choices: [{ message: { content } }] }));
    vi.stubGlobal("fetch", request);
    await expect(extract()).rejects.toMatchObject({ failure: { kind, retryCandidate } });
    expect(request).toHaveBeenCalledOnce();
  });

  it("treats a duplicate in the provider envelope as a non-retryable provider failure", async () => {
    const request = vi.fn(async () => new Response(
      '{"choices":[{"message":{"refusal":"private","refusal":null,"content":"{}"}}]}'
    ));
    vi.stubGlobal("fetch", request);
    await expect(extract()).rejects.toMatchObject({ failure: { kind: "provider", retryCandidate: false },
      message: expect.not.stringContaining("private") });
    expect(request).toHaveBeenCalledOnce();
  });

  it("rejects ambiguous serialized service drafts before the app uses them", async () => {
    const result = classify('{"totalMinor":399}');
    if (result.kind !== "review") throw Error(result.kind);
    const body = JSON.stringify({ draft: result.draft, attachment: null, extraction: {
      id: createUuid(), model: "test", provider: "fake", status: "completed", disclosure: "", duplicateReceiptId: null
    } });
    const request = vi.fn()
      .mockResolvedValueOnce(new Response(body.replace('"totalMinor":399', '"totalMinor":400,"totalMinor":399')))
      .mockResolvedValueOnce(new Response(body));
    vi.stubGlobal("fetch", request);
    const image = new File(["test"], "fixture.png", { type: "image/png" });
    await expect(extractReceipt(image)).rejects.toThrow(/ungültig/);
    expect(request).toHaveBeenCalledOnce();
    const signal = new AbortController().signal;
    await expect(extractReceipt(image, signal, "fixture.test")).resolves.toMatchObject({ draft: result.draft });
    const options = request.mock.calls[1][1];
    expect(options.signal).toBe(signal);
    expect(options.body.get("recipient")).toBe("fixture.test");
  });
});
