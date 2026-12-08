import { useState, useEffect } from "react";
import { Sparkles, Loader2, X, Download, PenSquare, RefreshCw, Wand2, ChevronLeft, ChevronRight } from "lucide-react";
import { useAuth } from "@clerk/clerk-react";
import api from "../../lib/api.js";

const EXAMPLES = [
  "Sunday service — 10:30am — Everyone welcome",
  "Church family dinner this Sunday at 5pm in the fellowship hall",
  "Easter Sunday services at 9am and 11am",
  "Youth night — Wednesday 7pm",
  "Week of prayer and fasting, Jan 5–11",
];

const REFINE_EXAMPLES = [
  "Make the headline bigger",
  "Less text",
  "Use a photo background",
  "Darker background",
  "Move the text to the top",
];

// Keys must match GRAPHIC_STYLES in server/src/lib/graphicDesign.js
const STYLES = [
  { key: "modern", label: "Modern" },
  { key: "minimal", label: "Minimal" },
  { key: "photo", label: "Photo" },
  { key: "bold", label: "Bold type" },
];

// initialImage: a Graphic Builder design (PNG data URL) to polish instead of generating from a prompt.
// aspect: square | portrait | landscape — the shape that design should keep.
export default function FullGraphicModal({ open, onClose, onUse, initialImage, aspect = "square", useLabel }) {
  const { getToken } = useAuth();
  const [prompt, setPrompt] = useState("");
  const [style, setStyle] = useState("modern");
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState(null);
  // Every version made in this session, so a refine that misses can be undone.
  // url has the logo placed; baseUrl is the same graphic without it, which is what gets refined.
  const [versions, setVersions] = useState([]);
  const [current, setCurrent] = useState(0);
  const [instruction, setInstruction] = useState("");
  const [refining, setRefining] = useState(false);
  const fromBuilder = !!initialImage;
  const version = versions[current];

  useEffect(() => {
    if (open && initialImage) {
      setVersions([{ url: initialImage, baseUrl: initialImage }]);
      setCurrent(0);
      setInstruction("");
      setError(null);
    }
  }, [open, initialImage]);
  const resultUrl = version?.url ?? null;

  async function generate() {
    if (!prompt.trim() || generating) return;
    setGenerating(true);
    setError(null);
    try {
      const token = await getToken();
      const { data } = await api.post("/ai/generate-graphic", { prompt, style }, {
        headers: { Authorization: `Bearer ${token}` },
      });
      setVersions([{ url: data.url, baseUrl: data.baseUrl ?? data.url }]);
      setCurrent(0);
    } catch (err) {
      setError(err?.response?.data?.error || "Generation failed. Try rephrasing your prompt.");
    } finally {
      setGenerating(false);
    }
  }

  async function refine() {
    if (!instruction.trim() || !version || refining) return;
    setRefining(true);
    setError(null);
    try {
      const token = await getToken();
      const { data } = await api.post("/ai/refine-graphic", { image: version.baseUrl, instruction, fromBuilder, aspect }, {
        headers: { Authorization: `Bearer ${token}` },
      });
      // Refining an earlier version drops the ones after it, like undo then a new edit
      const next = [...versions.slice(0, current + 1), { url: data.url, baseUrl: data.baseUrl ?? data.url }];
      setVersions(next);
      setCurrent(next.length - 1);
      setInstruction("");
    } catch (err) {
      setError(err?.response?.data?.error || "Couldn't make that change. Try wording it differently.");
    } finally {
      setRefining(false);
    }
  }

  function handleUse() {
    if (!resultUrl) return;
    // Convert data URL → File, pass to parent
    fetch(resultUrl)
      .then((r) => r.blob())
      .then((blob) => {
        const file = new File([blob], `ai-graphic-${Date.now()}.png`, { type: blob.type || "image/png" });
        onUse(file);
        onClose();
      });
  }

  function handleDownload() {
    const a = document.createElement("a");
    a.href = resultUrl;
    a.download = `ai-graphic-${Date.now()}.png`;
    a.click();
  }

  function tryAgain() {
    if (fromBuilder) { setVersions((v) => v.slice(0, 1)); setCurrent(0); setInstruction(""); setError(null); return; }
    setVersions([]);
    setCurrent(0);
    setInstruction("");
    setError(null);
  }

  function handleClose() {
    tryAgain();
    setPrompt("");
    onClose();
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 pt-5 pb-4 border-b border-gray-100">
          <div className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-violet-100 flex items-center justify-center flex-shrink-0">
              <Wand2 className="h-4 w-4 text-violet-600" />
            </div>
            <div>
              <h3 className="text-[15px] font-semibold text-gray-900 leading-none">{fromBuilder ? "Polish with AI" : "Generate Full Graphic"}</h3>
              <p className="text-[11px] text-gray-400 mt-0.5">{fromBuilder ? "Tell AI what to change — your design is the starting point" : "AI designs the complete image — text, layout, and all"}</p>
            </div>
          </div>
          <button
            onClick={handleClose}
            className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-6">
          {!resultUrl ? (
            <>
              <textarea
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder='What is it for? Include the exact words to show, e.g. "Church Family Dinner — this Sunday at 5pm — fellowship hall"'
                rows={4}
                className="w-full text-[13px] rounded-xl border border-gray-200 px-3.5 py-3 resize-none outline-none focus:border-violet-400 focus:ring-2 focus:ring-violet-100 transition-all placeholder-gray-400"
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) generate();
                }}
              />

              {/* Style picker */}
              <div className="mt-3 flex items-center gap-1.5">
                <span className="text-[11px] font-medium text-gray-500 mr-1">Style</span>
                {STYLES.map((s) => (
                  <button
                    key={s.key}
                    onClick={() => setStyle(s.key)}
                    className={
                      "px-3 py-1 rounded-full text-[11px] font-medium border transition-colors " +
                      (style === s.key
                        ? "bg-violet-600 border-violet-600 text-white"
                        : "bg-white border-gray-200 text-gray-600 hover:border-violet-300")
                    }
                  >
                    {s.label}
                  </button>
                ))}
              </div>

              {/* Example chips */}
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {EXAMPLES.map((ex) => (
                  <button
                    key={ex}
                    onClick={() => setPrompt(ex)}
                    className="px-2.5 py-1 rounded-full text-[11px] bg-gray-100 text-gray-600 hover:bg-violet-100 hover:text-violet-700 transition-colors"
                  >
                    {ex}
                  </button>
                ))}
              </div>

              {error && (
                <div className="mt-3 px-3.5 py-2.5 rounded-xl bg-red-50 border border-red-100">
                  <p className="text-[12px] text-red-600">{error}</p>
                </div>
              )}

              <button
                onClick={generate}
                disabled={!prompt.trim() || generating}
                className="mt-4 w-full flex items-center justify-center gap-2 py-3 rounded-xl text-[13px] font-semibold text-white bg-violet-600 hover:bg-violet-700 disabled:opacity-50 transition-colors"
              >
                {generating ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Designing your graphic…
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    Generate graphic
                  </>
                )}
              </button>

              {generating && (
                <p className="text-center text-[11px] text-gray-400 mt-2">This takes 15–30 seconds — hang tight</p>
              )}
            </>
          ) : (
            <>
              <div className="relative">
                <img
                  src={resultUrl}
                  alt="AI generated graphic"
                  className={"w-full rounded-xl border border-gray-100 shadow-sm transition-opacity " + (refining ? "opacity-40" : "")}
                />
                {refining && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2">
                    <Loader2 className="h-6 w-6 animate-spin text-violet-600" />
                    <span className="text-[12px] font-medium text-gray-700">Making your change… 15–40 seconds</span>
                  </div>
                )}
              </div>

              {versions.length > 1 && (
                <div className="mt-2 flex items-center justify-center gap-2 text-[11px] text-gray-500">
                  <button
                    onClick={() => setCurrent((i) => Math.max(0, i - 1))}
                    disabled={current === 0 || refining}
                    className="p-1 rounded-md hover:bg-gray-100 disabled:opacity-30"
                    title="Previous version"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  Version {current + 1} of {versions.length}
                  <button
                    onClick={() => setCurrent((i) => Math.min(versions.length - 1, i + 1))}
                    disabled={current === versions.length - 1 || refining}
                    className="p-1 rounded-md hover:bg-gray-100 disabled:opacity-30"
                    title="Next version"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              )}

              {/* Refine: tweak this graphic instead of starting over */}
              <div className="mt-4">
                <label className="text-[12px] font-medium text-gray-700">{fromBuilder && versions.length === 1 ? "What should AI change?" : "Refine this graphic"}</label>
                <div className="mt-1.5 flex gap-2">
                  <input
                    type="text"
                    value={instruction}
                    onChange={(e) => setInstruction(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") refine(); }}
                    disabled={refining}
                    placeholder='What should change? e.g. "Make the date bigger"'
                    className="flex-1 min-w-0 text-[13px] rounded-xl border border-gray-200 px-3.5 py-2.5 outline-none focus:border-violet-400 focus:ring-2 focus:ring-violet-100 transition-all placeholder-gray-400 disabled:bg-gray-50"
                  />
                  <button
                    onClick={refine}
                    disabled={!instruction.trim() || refining}
                    className="flex items-center gap-1.5 px-4 rounded-xl text-[12px] font-semibold text-white bg-violet-600 hover:bg-violet-700 disabled:opacity-50 transition-colors"
                  >
                    {refining ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
                    Refine
                  </button>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {REFINE_EXAMPLES.map((ex) => (
                    <button
                      key={ex}
                      onClick={() => setInstruction(ex)}
                      disabled={refining}
                      className="px-2.5 py-1 rounded-full text-[11px] bg-gray-100 text-gray-600 hover:bg-violet-100 hover:text-violet-700 transition-colors"
                    >
                      {ex}
                    </button>
                  ))}
                </div>
                {error && (
                  <div className="mt-3 px-3.5 py-2.5 rounded-xl bg-red-50 border border-red-100">
                    <p className="text-[12px] text-red-600">{error}</p>
                  </div>
                )}
              </div>
              <div className="mt-4 space-y-2">
                <button
                  onClick={handleUse}
                  disabled={refining}
                  className="w-full flex items-center justify-center gap-2 py-3 rounded-xl text-[13px] font-semibold text-white transition-opacity hover:opacity-90"
                  style={{ background: "var(--brand-primary)" }}
                >
                  <PenSquare className="h-4 w-4" />
                  {useLabel ?? "Create post with this graphic"}
                </button>
                <div className="flex gap-2">
                  <button
                    onClick={tryAgain}
                    disabled={refining}
                    className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-[12px] font-medium text-gray-600 border border-gray-200 hover:bg-gray-50 transition-colors"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    {fromBuilder ? "Back to my design" : "Start over"}
                  </button>
                  <button
                    onClick={handleDownload}
                    className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-[12px] font-medium text-gray-600 border border-gray-200 hover:bg-gray-50 transition-colors"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
