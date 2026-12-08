import { useState } from "react";
import { fabric } from "fabric";
import {
  Bold, Italic, AlignLeft, AlignCenter, AlignRight, Minus, Plus, Copy, Trash2, Lock, Unlock,
  ArrowUp, ArrowDown, Sparkles, Loader2, MoveHorizontal, Droplet, LayoutGrid,
  AlignStartVertical, AlignCenterVertical, AlignEndVertical,
  AlignStartHorizontal, AlignCenterHorizontal, AlignEndHorizontal, Square as SquareIcon,
} from "lucide-react";
import { ToolButton, Divider, Popover, ColorPicker, Slider, SectionHead } from "./ui.jsx";
import { isTextObj, loadGoogleFont, alignToPage, alignSelection } from "./fabricHelpers.js";

const PAGE_ALIGN = [
  ["left", "Left", AlignStartVertical], ["center", "Center", AlignCenterVertical], ["right", "Right", AlignEndVertical],
  ["top", "Top", AlignStartHorizontal], ["middle", "Middle", AlignCenterHorizontal], ["bottom", "Bottom", AlignEndHorizontal],
];

function PositionMenu({ onAlign, label = "Position", help }) {
  return (
    <Popover
      title={label}
      width={220}
      button={<ToolButton title={label}><LayoutGrid className="h-4 w-4" /><span className="hidden xl:inline">{label}</span></ToolButton>}
    >
      <SectionHead>{help}</SectionHead>
      <div className="grid grid-cols-3 gap-1">
        {PAGE_ALIGN.map(([key, text, Icon]) => (
          <button key={key} type="button" onClick={() => onAlign(key)}
            className="flex flex-col items-center gap-1 py-2 rounded-lg text-[11px] text-gray-600 hover:bg-gray-100">
            <Icon className="h-4 w-4" />{text}
          </button>
        ))}
      </div>
    </Popover>
  );
}

function OpacityMenu({ obj, update }) {
  return (
    <Popover title="Transparency" width={220}
      button={<ToolButton title="Transparency"><Droplet className="h-4 w-4" /></ToolButton>}>
      <Slider label="Opacity" min={5} max={100} value={Math.round((obj.opacity ?? 1) * 100)}
        onChange={(v) => update({ opacity: v / 100 })} format={(v) => `${v}%`} />
    </Popover>
  );
}

export default function ContextToolbar({ canvas, obj, brandColors, fontOptions, onEdit, onDuplicate, onDelete, onToggleLock, onAiSuggest }) {
  const [suggesting, setSuggesting] = useState(false);
  const [aiError, setAiError] = useState(null);

  if (!canvas || !obj) {
    return (
      <p className="text-[12px] text-gray-400 px-2 truncate">
        <span className="lg:hidden">Tap anything on the design to edit it</span>
        <span className="hidden lg:inline">Click anything to edit it · double-click text to type · drag to move · Ctrl+Z to undo</span>
      </p>
    );
  }

  function update(props) {
    obj.set(props);
    if (isTextObj(obj)) obj.initDimensions?.();
    obj.setCoords();
    canvas.requestRenderAll();
    onEdit();
  }

  const locked = !!obj.userLocked;
  const common = (
    <>
      <Divider />
      {!locked && <PositionMenu help="Line up with the page" onAlign={(w) => { alignToPage(canvas, obj, w); canvas.requestRenderAll(); onEdit(); }} />}
      {!locked && obj.type !== "activeSelection" && (
        <>
          <ToolButton title="Bring forward" onClick={() => { canvas.bringForward(obj); canvas.requestRenderAll(); onEdit(); }}><ArrowUp className="h-4 w-4" /></ToolButton>
          <ToolButton title="Send backward" onClick={() => { canvas.sendBackwards(obj); canvas.requestRenderAll(); onEdit(); }}><ArrowDown className="h-4 w-4" /></ToolButton>
        </>
      )}
      {!locked && <ToolButton title="Duplicate (Ctrl+D)" onClick={onDuplicate}><Copy className="h-4 w-4" /></ToolButton>}
      {obj.type !== "activeSelection" && (
        <ToolButton title={locked ? "Unlock" : "Lock in place"} active={locked} onClick={onToggleLock}>
          {locked ? <Lock className="h-4 w-4" /> : <Unlock className="h-4 w-4" />}
        </ToolButton>
      )}
      {!locked && <ToolButton title="Delete (Del)" onClick={onDelete} className="hover:!bg-red-50 hover:!text-red-600"><Trash2 className="h-4 w-4" /></ToolButton>}
    </>
  );

  if (locked) {
    return <div className="flex items-center gap-1"><span className="text-[12px] text-gray-500 px-2">Locked — unlock to edit</span>{common}</div>;
  }

  // ── Several things selected
  if (obj.type === "activeSelection") {
    return (
      <div className="flex items-center gap-1">
        <span className="text-[12px] font-medium text-gray-600 px-2 flex-shrink-0">{obj.size()} selected</span>
        <PositionMenu label="Align" help="Line up with each other" onAlign={(w) => { alignSelection(canvas, w); onEdit(); }} />
        {common}
      </div>
    );
  }

  // ── Text
  if (isTextObj(obj)) {
    const size = Math.round(obj.fontSize ?? 24);
    const align = obj.textAlign ?? "left";
    const AlignIcon = { left: AlignLeft, center: AlignCenter, right: AlignRight, justify: AlignLeft }[align] ?? AlignLeft;
    const nextAlign = { left: "center", center: "right", right: "left", justify: "left" }[align];

    async function suggest() {
      setSuggesting(true);
      setAiError(null);
      try { await onAiSuggest(obj); } catch (err) { setAiError(err?.response?.data?.error || "No suggestion — try again"); }
      finally { setSuggesting(false); }
    }

    return (
      <div className="flex items-center gap-1">
        <select
          value={obj.fontFamily}
          onChange={(e) => { const f = e.target.value; loadGoogleFont(f).then(() => update({ fontFamily: f })); }}
          className="h-8 w-36 text-[12px] rounded-lg border border-gray-200 px-2 outline-none focus:border-gray-400 flex-shrink-0"
          title="Font"
        >
          {fontOptions.map((f) => <option key={f} value={f}>{f}</option>)}
        </select>
        <div className="flex items-center border border-gray-200 rounded-lg h-8 flex-shrink-0">
          <button type="button" className="px-1.5 h-full text-gray-500 hover:text-gray-900" title="Smaller" onClick={() => update({ fontSize: Math.max(6, size - 2) })}><Minus className="h-3.5 w-3.5" /></button>
          <input
            type="number" value={size} min={6} max={400}
            onChange={(e) => { const v = +e.target.value; if (v >= 6 && v <= 400) update({ fontSize: v }); }}
            className="w-10 text-center text-[12px] outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
            title="Font size"
          />
          <button type="button" className="px-1.5 h-full text-gray-500 hover:text-gray-900" title="Bigger" onClick={() => update({ fontSize: Math.min(400, size + 2) })}><Plus className="h-3.5 w-3.5" /></button>
        </div>
        <ColorPicker title="Text color" color={obj.fill} brandColors={brandColors} onChange={(c) => update({ fill: c })} />
        <ToolButton title="Bold" active={obj.fontWeight === "bold" || +obj.fontWeight >= 600} onClick={() => update({ fontWeight: obj.fontWeight === "bold" || +obj.fontWeight >= 600 ? "normal" : "bold" })}><Bold className="h-4 w-4" /></ToolButton>
        <ToolButton title="Italic" active={obj.fontStyle === "italic"} onClick={() => update({ fontStyle: obj.fontStyle === "italic" ? "normal" : "italic" })}><Italic className="h-4 w-4" /></ToolButton>
        <ToolButton title={`Align ${nextAlign}`} onClick={() => update({ textAlign: nextAlign })}><AlignIcon className="h-4 w-4" /></ToolButton>
        <Popover title="Spacing" width={230} button={<ToolButton title="Spacing"><MoveHorizontal className="h-4 w-4" /></ToolButton>}>
          <div className="space-y-3">
            <Slider label="Letter spacing" min={-100} max={800} step={10} value={obj.charSpacing ?? 0} onChange={(v) => update({ charSpacing: v })} />
            <Slider label="Line spacing" min={0.7} max={2.5} step={0.05} value={obj.lineHeight ?? 1.16} onChange={(v) => update({ lineHeight: v })} format={(v) => v.toFixed(2)} />
          </div>
        </Popover>
        <Popover title="Effects" width={230} button={<ToolButton title="Effects"><Droplet className="h-4 w-4" /></ToolButton>}>
          <div className="space-y-3">
            <Slider label="Opacity" min={5} max={100} value={Math.round((obj.opacity ?? 1) * 100)} onChange={(v) => update({ opacity: v / 100 })} format={(v) => `${v}%`} />
            <label className="flex items-center gap-2 text-[12px] text-gray-600 cursor-pointer">
              <input type="checkbox" checked={!!obj.shadow} className="accent-gray-900"
                onChange={(e) => update({ shadow: e.target.checked ? new fabric.Shadow({ color: "rgba(0,0,0,0.35)", blur: 8, offsetX: 0, offsetY: 2 }) : null })} />
              Soft shadow (helps text on photos)
            </label>
          </div>
        </Popover>
        <ToolButton title="Suggest text with AI" onClick={suggest} disabled={suggesting} className="text-violet-700 hover:!bg-violet-50">
          {suggesting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          <span className="hidden xl:inline">Rewrite</span>
        </ToolButton>
        {aiError && <span className="text-[11px] text-red-500 flex-shrink-0">{aiError}</span>}
        {common}
      </div>
    );
  }

  // ── Line
  if (obj.type === "line") {
    return (
      <div className="flex items-center gap-1">
        <ColorPicker title="Line color" color={obj.stroke} brandColors={brandColors} onChange={(c) => update({ stroke: c })} />
        <Popover title="Thickness" width={220} button={<ToolButton title="Thickness"><Minus className="h-4 w-4" /></ToolButton>}>
          <Slider label="Thickness" min={1} max={30} value={obj.strokeWidth ?? 2} onChange={(v) => update({ strokeWidth: v })} format={(v) => `${v}px`} />
        </Popover>
        <OpacityMenu obj={obj} update={update} />
        {common}
      </div>
    );
  }

  // ── Shapes
  if (["rect", "circle", "triangle"].includes(obj.type)) {
    const hasStroke = obj.strokeWidth > 0 && obj.stroke && obj.stroke !== "transparent";
    return (
      <div className="flex items-center gap-1">
        <ColorPicker title="Fill color" color={obj.fill} brandColors={brandColors} onChange={(c) => update({ fill: c })} />
        <Popover title="Border" width={232} button={<ToolButton title="Border & corners"><SquareIcon className="h-4 w-4" /></ToolButton>}>
          <div className="space-y-3">
            <Slider label="Border width" min={0} max={30} value={hasStroke ? obj.strokeWidth : 0}
              onChange={(v) => update({ strokeWidth: v, stroke: v === 0 ? "transparent" : (hasStroke ? obj.stroke : "#ffffff") })} format={(v) => `${v}px`} />
            {hasStroke && (
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-gray-500">Border color</span>
                <ColorPicker title="Border color" color={obj.stroke} brandColors={brandColors} onChange={(c) => update({ stroke: c })} />
              </div>
            )}
            {obj.type === "rect" && (
              <Slider label="Rounded corners" min={0} max={Math.round(Math.min(obj.width, obj.height) / 2)} value={obj.rx ?? 0} onChange={(v) => update({ rx: v, ry: v })} />
            )}
          </div>
        </Popover>
        <OpacityMenu obj={obj} update={update} />
        {common}
      </div>
    );
  }

  // ── Icons (recolor by reloading the SVG in the new color)
  if (obj.customType === "icon") {
    function recolor(c) {
      const url = `https://api.iconify.design/${obj.iconPrefix}/${obj.iconName}.svg?color=${encodeURIComponent(c)}&width=160&height=160`;
      obj.setSrc(url, () => { obj.set({ iconColor: c }); canvas.requestRenderAll(); onEdit(); }, { crossOrigin: "anonymous" });
    }
    return (
      <div className="flex items-center gap-1">
        <ColorPicker title="Icon color" color={obj.iconColor} brandColors={brandColors} onChange={recolor} />
        <OpacityMenu obj={obj} update={update} />
        {common}
      </div>
    );
  }

  // ── Images and logo
  return (
    <div className="flex items-center gap-1">
      <span className="text-[12px] font-medium text-gray-600 px-2 flex-shrink-0">{obj.customType === "logo" ? "Logo" : "Image"}</span>
      <OpacityMenu obj={obj} update={update} />
      {common}
    </div>
  );
}
