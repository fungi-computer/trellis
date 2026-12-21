import { focusStepFields } from "./step-panel.js";
import { AppStatusBar } from "@fungi.computer/caps/blocks/app-status-bar";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogClose,
} from "@fungi.computer/caps/components/dialog";
import { Button } from "@fungi.computer/caps/components/button";
import { useContainerWidth } from "@fungi.computer/caps/lib/container-width";
import { ResizeHandle } from "@fungi.computer/caps/components/resize-handle";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { MaosaicoRank } from "@fungi.computer/maosaico";

/** Whether a narrow window has its inspector sheet open. */
export type EditorView = "canvas" | "panel";

const defaultPanel = 360;
const narrowest = 280;
const widest = 560;
/** Editor layout follows the App's width, including a floating window. */
export function useNarrowEditor(element: HTMLElement | null) {
  const width = useContainerWidth(element);
  return width !== null && width <= 900;
}

/**
 * The canvas with one panel at its right: a hairline between them and a
 * handle to widen the panel, no frame, header, collapse or zoom of its own.
 * A narrow window keeps its canvas visible behind a nonmodal inspector sheet.
 */
export function EditorLayout({
  canvas,
  panel,
  panelLabel,
  view,
  onView,
  narrowActions,
  focusFirstField = false,
}: {
  narrowActions?: ReactNode;
  focusFirstField?: boolean;
  canvas: ReactNode;
  panel: ReactNode;
  panelLabel: string;
  view: EditorView;
  onView: (view: EditorView) => void;
}) {
  const popup = useRef<HTMLDivElement>(null);
  const focusFields = useCallback(() => focusStepFields(popup.current), []);
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  const [canvasBody, setCanvasBody] = useState<HTMLDivElement | null>(null);
  const total = useContainerWidth(stage) ?? 0;
  const narrow = total > 0 && total <= 900;
  const [panelWidth, setPanelWidth] = useState(defaultPanel);
  const drag = useRef<{ x: number; width: number } | null>(null);
  const clamp = (width: number) => Math.min(widest, Math.max(narrowest, width));
  if (narrow)
    return (
      <div className="wf-stage wf-stage-phone" ref={setStage}>
        <div className="wf-stage-body" ref={setCanvasBody}>
          {canvas}
        </div>
        <Dialog
          modal={false}
          open={view === "panel"}
          onOpenChange={(open) => {
            if (!open) onView("canvas");
          }}
        >
          <DialogContent
            container={canvasBody}
            size="sheet"
            render={<MaosaicoRank layer="dialog" />}
            className="wf-inspector-sheet"
            ref={popup}
            initialFocus={focusFirstField ? focusFields : false}
          >
            <header className="wf-sheet-header">
              <DialogTitle>{panelLabel}</DialogTitle>
              <DialogClose
                render={<Button size="xs" variant="ghost" />}
                aria-label="Close inspector"
              >
                Close
              </DialogClose>
            </header>
            {panel}
          </DialogContent>
        </Dialog>
        {narrowActions ? (
          <AppStatusBar
            className="wf-editor-footer"
            aria-label="Workflow controls"
          >
            <div
              className="wf-footer-actions"
              role="group"
              aria-label="Commands"
            >
              {narrowActions}
            </div>
          </AppStatusBar>
        ) : null}
      </div>
    );
  return (
    <div className="wf-stage" ref={setStage}>
      <div className="wf-stage-body" ref={setCanvasBody}>
        {canvas}
      </div>
      <ResizeHandle
        className="wf-panel-handle"
        aria-label="Panel width"
        orientation="vertical"
        value={total - panelWidth}
        min={total - widest}
        max={total - narrowest}
        style={{ insetInlineEnd: panelWidth }}
        onValueChange={(position) => {
          setPanelWidth(clamp(total - position));
        }}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { x: event.clientX, width: panelWidth };
        }}
        onPointerMove={(event) => {
          if (drag.current)
            setPanelWidth(
              clamp(drag.current.width + drag.current.x - event.clientX),
            );
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
      />
      <aside
        className="wf-panel"
        aria-label={panelLabel}
        style={{ width: panelWidth }}
      >
        {panel}
      </aside>
    </div>
  );
}
