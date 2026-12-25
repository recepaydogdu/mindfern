import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Documents } from "../src/editor/documents";
import { Workspace } from "../src/store/workspace";
import { problemOf, type Recorded, Recorder } from "../src/voice/recorder";
import { BARS, packPeaks, readPeaks, toPcm } from "../src/voice/sound";
import { partBlocks, Speech, type SpeechProblem } from "../src/voice/speech";

const place = { page: "p", block: "b" };

describe("dalga", () => {
  it("her uzunluktan 72 çubuk çıkar ve geri okunur", () => {
    for (const length of [1, 71, 72, 5000]) {
      const bars = readPeaks(packPeaks(Array.from({ length }, (_, i) => i / length + 0.5)));
      expect(bars).toHaveLength(BARS);
      expect(Math.max(...bars)).toBe(1);
    }
    expect(packPeaks([])).toBe("");
    expect(readPeaks("bozuk veri!")).toEqual([]);
  });
  it("sessizlik gürültü gibi büyütülmez", () => expect(Math.max(...readPeaks(packPeaks([0.0001, 0.0002])))).toBeLessThan(0.1));
  it("taşan örnekler ters dönmez", () => expect([...new Int16Array(toPcm(new Float32Array([2, -2, 0])).buffer)]).toEqual([32767, -32767, 0]));
});

/** Tarayıcının kaydedicisi yerine geçer. */
class FakeMedia {
  static last: FakeMedia;
  static isTypeSupported = (type: string) => type === "audio/mp4";
  mimeType = "audio/mp4";
  ondataavailable = (_: { data: Blob }) => {};
  onstop = async () => {};
  onpause = () => {};
  onresume = () => {};
  onerror = () => {};
  constructor() {
    FakeMedia.last = this;
  }
  start() {}
  pause = () => this.onpause();
  resume = () => this.onresume();
  stop() {
    this.give("son");
    void this.onstop();
  }
  give = (text: string, size = text.length) => this.ondataavailable({ data: Object.defineProperty(new Blob([text]), "size", { value: size }) });
}
class FakeNode {
  stream = {};
  fftSize = 2048;
  connect = (next: unknown) => next;
  getFloatTimeDomainData = (into: Float32Array) => into.fill(0.1);
}

describe("kayıt", () => {
  let lose = () => {};
  const track = { stop: vi.fn(), addEventListener: (_: string, run: () => void) => (lose = run) };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] } as unknown as MediaStream;
  beforeEach(() => {
    track.stop.mockClear();
    vi.useFakeTimers();
    vi.stubGlobal("MediaRecorder", FakeMedia);
    vi.stubGlobal("AudioContext", class {
      resume = async () => {};
      close = async () => {};
    });
    for (const name of ["BiquadFilterNode", "DynamicsCompressorNode", "AnalyserNode", "MediaStreamAudioDestinationNode", "MediaStreamAudioSourceNode"]) vi.stubGlobal(name, FakeNode);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const make = () => {
    const kept: [string, unknown][] = [];
    const done: Recorded[] = [];
    const recorder = new Recorder({ microphone: async () => stream, keep: async (part, about) => void kept.push([await part.text(), about]) });
    recorder.onDone = async (one) => void done.push(one);
    return { recorder, kept, done };
  };

  it("duraklatılan süre sayılmaz; aynı anda tek kayıt olur; mikrofon bırakılır", async () => {
    const { recorder, kept, done } = make();
    await recorder.start(place, "Not");
    expect(await recorder.start({ page: "x", block: "y" }, "İkinci")).toBeUndefined();
    expect(recorder.place).toEqual(place);
    vi.advanceTimersByTime(3000);
    FakeMedia.last.give("bir");
    recorder.pause();
    vi.advanceTimersByTime(60_000);
    recorder.resume();
    vi.advanceTimersByTime(2000);
    await recorder.finish();
    expect(done).toHaveLength(1);
    expect(done[0]!.seconds).toBeCloseTo(5, 0);
    expect(done[0]!.about).toMatchObject({ ...place, name: "Not.m4a" });
    expect(kept.map(([text]) => text)).toEqual(["bir", "son"]);
    // Bilgi yalnız ilk parçayla gider; sonrakiler onun altına eklenir.
    expect(kept.map(([, about]) => !!about)).toEqual([true, false]);
    expect(track.stop).toHaveBeenCalled();
    expect(recorder.busy).toBe(false);
  });

  it("dosya sınırında ve mikrofon çıkınca kendiliğinden biter", async () => {
    for (const [cut, why] of [[() => FakeMedia.last.give("çok", 26_000_000), "full"], [() => lose(), "lost"]] as const) {
      const { recorder, done } = make();
      const said: string[] = [];
      recorder.onCut = (each) => said.push(each);
      await recorder.start(place, "Not");
      FakeMedia.last.give("a");
      cut();
      await recorder.finish();
      expect(said).toEqual([why]);
      expect(done).toHaveLength(1);
    }
  });

  it("izin yoksa nedeni söylenir ve yeniden denenebilir", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const recorder = new Recorder({ microphone: () => Promise.reject(new DOMException("", "NotAllowedError")), keep: async () => {} });
    expect(await recorder.start(place, "Not")).toBe("denied");
    expect(recorder.busy).toBe(false);
    expect(problemOf(new DOMException("", "NotFoundError"))).toBe("noMicrophone");
  });
});

describe("yazıya çevirme", () => {
  const machine = (over: object) => ({
    model: async () => ({ ready: true, loading: false, size: 5 }),
    load: async () => true,
    stopLoad: async () => {},
    remove: async () => {},
    sound: async () => new ArrayBuffer(4),
    write: async () => [{ at: 0, text: "Merhaba." }],
    stop: async () => {},
    onLoad: async () => () => {},
    onPart: async () => () => {},
    ...over,
  });
  const run = async (over: object) => {
    const speech = new Speech(machine(over) as never);
    const said: (SpeechProblem | number)[] = [];
    speech.onProblem = (problem) => said.push(problem);
    let parts = 0;
    speech.onPart = () => void parts++;
    speech.onEnd = () => void (parts && said.push(parts));
    await speech.write(place, "f");
    expect(speech.job).toBeUndefined();
    return said;
  };
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("OfflineAudioContext", class {
      decodeAudioData = async () => ({ length: 2, numberOfChannels: 1, getChannelData: () => new Float32Array(2) });
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("her hata kendi adıyla söylenir", async () => {
    expect(await run({})).toEqual([1]);
    expect(await run({ write: async () => [] })).toEqual(["noSpeech"]);
    expect(await run({ sound: () => Promise.reject(new Error()) })).toEqual(["missing"]);
    expect(await run({ write: () => Promise.reject(new Error()) })).toEqual(["failed"]);
    const absent = { model: async () => ({ ready: false, loading: false, size: 5 }) };
    expect(await run({ ...absent, load: () => Promise.reject({ kind: "other" }) })).toEqual(["offline"]);
    expect(await run({ ...absent, load: () => Promise.reject({ kind: "full" }) })).toEqual(["full"]);
    // Durdurulan indirme hata değildir.
    expect(await run({ ...absent, load: async () => false })).toEqual([]);
  });
});

describe("sayfaya yerleştirme", () => {
  it("sayfa açık olsa da olmasa da ses ve yazısı bloğun yerine gelir", async () => {
    for (const opened of [false, true]) {
      const space = new Workspace(
        { pages: [], settings: {} },
        { apply: async () => {}, content: async () => null },
      );
      space.putPages([{ id: "p", set: { title: "Sayfa", kind: "page", position: "a" } }] as never);
      space.putContent("p", { v: 1, blocks: [{ id: "s", type: "callout", children: [{ id: "b", type: "audio" }] }, { id: "z", type: "text" }] });
      const documents = new Documents(space, "tr");
      if (opened) await documents.open("p");
      expect(await documents.update("p", "b", { file: "f", seconds: 3 })).toBe(true);
      expect(await documents.insertAfter("p", "b", partBlocks("b", [{ at: 65.4, text: "İkinci dakika." }], () => "1:05"))).toBe(true);
      expect(await documents.update("p", "yok", { file: "f" })).toBe(false);
      await space.saver.flush();
      const { blocks } = (await space.content("p")) as never as { blocks: { children: object[] }[] };
      expect(blocks[0]!.children).toMatchObject([
        { id: "b", type: "audio", props: { file: "f", seconds: 3 } },
        { type: "text", content: [{ text: "1:05", link: "mindfern://time/b/65" }, { text: " İkinci dakika." }] },
      ]);
    }
  });
});

it("parçalar beklemeden gelir; yinelenen ve daha önce verilen bir daha gelmez", async () => {
  vi.stubGlobal("OfflineAudioContext", class {
    decodeAudioData = async () => ({ length: 2, numberOfChannels: 1, getChannelData: () => new Float32Array(2) });
  });
  const parts = ["Merhaba.", "Teşekkürler.", " teşekkürler.", "Teşekkürler.", "Merhaba."].map((text, at) => ({ at, text }));
  let tell: (percent: number, part?: { at: number; text: string }) => void = () => {};
  let finish: (all: typeof parts) => void = () => {};
  const speech = new Speech({
    model: async () => ({ ready: true, loading: false, size: 5 }),
    sound: async () => new ArrayBuffer(4),
    write: () => new Promise((done) => (finish = done)),
    onLoad: async () => () => {},
    onPart: async (run: typeof tell) => ((tell = run), () => {}),
  } as never);
  const said: number[] = [];
  const ends: boolean[] = [];
  speech.onPart = (_, { at }) => said.push(at);
  speech.onEnd = (whole) => ends.push(whole);
  speech.open();
  const writing = speech.write({ page: "p", block: "b" }, "f");
  await vi.waitFor(() => expect(speech.job?.phase).toBe("writing"));
  for (const part of parts.slice(0, 3)) tell(50, part);
  expect(said).toEqual([0, 1]);
  expect(speech.job).toMatchObject({ percent: 50 });
  finish(parts);
  await writing;
  // Bildirimi gelmeyenler sonda tamamlanır.
  expect(said).toEqual([0, 1, 4]);
  expect(ends).toEqual([true]);
  tell(100, { at: 9, text: "Geç kalan" });
  expect(said).toHaveLength(3);
  vi.unstubAllGlobals();
});
