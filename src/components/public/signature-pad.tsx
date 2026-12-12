"use client";

import { useCallback, useEffect, useRef } from "react";
import type { PointerEvent as ReactPointerEvent, RefObject } from "react";
import { Button } from "@/components/ui/button";
import { PencilIcon, RotateCcwIcon } from "@/components/ui/icons";

interface Point {
  readonly x: number;
  readonly y: number;
}

const INK_COLOR = "#141a18";
const CANVAS_BG = "#FFFFFF";
const STROKE_WIDTH = 2.4;

export interface SignaturePadProps {
  /** The canvas, read by the form to export the signature as PNG. */
  readonly canvasRef: RefObject<HTMLCanvasElement | null>;
  readonly hasDrawn: boolean;
  readonly onDrawnChange: (hasDrawn: boolean) => void;
  readonly disabled: boolean;
}

function prepareStroke(ctx: CanvasRenderingContext2D): void {
  ctx.strokeStyle = INK_COLOR;
  ctx.lineWidth = STROKE_WIDTH;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
}

/** Draw-with-finger signature area of the public TCLE page, with its "Limpar" action. */
export function SignaturePad({ canvasRef, hasDrawn, onDrawnChange, disabled }: SignaturePadProps) {
  const logicalSizeRef = useRef<{ width: number; height: number }>({ width: 600, height: 220 });
  const isDrawingRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const lastPointRef = useRef<Point | null>(null);
  const lastMidPointRef = useRef<Point | null>(null);

  const resetStroke = useCallback(() => {
    isDrawingRef.current = false;
    activePointerIdRef.current = null;
    lastPointRef.current = null;
    lastMidPointRef.current = null;
  }, []);

  useEffect(() => {
    const rafId = window.requestAnimationFrame(() => {
      const canvas = canvasRef.current;
      if (canvas === null) return;
      const rect = canvas.getBoundingClientRect();
      const logicalWidth = Math.max(300, Math.round(rect.width));
      const logicalHeight = Math.max(180, Math.round(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      logicalSizeRef.current = { width: logicalWidth, height: logicalHeight };
      canvas.width = Math.round(logicalWidth * dpr);
      canvas.height = Math.round(logicalHeight * dpr);

      const ctx = canvas.getContext("2d");
      if (ctx === null) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = CANVAS_BG;
      ctx.fillRect(0, 0, logicalWidth, logicalHeight);
      prepareStroke(ctx);
    });
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [canvasRef]);

  const getCanvasPoint = useCallback(
    (event: ReactPointerEvent<HTMLCanvasElement>): Point | null => {
      const canvas = canvasRef.current;
      if (canvas === null) return null;
      const rect = canvas.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return null;
      const { width, height } = logicalSizeRef.current;
      return {
        x: ((event.clientX - rect.left) / rect.width) * width,
        y: ((event.clientY - rect.top) / rect.height) * height,
      };
    },
    [canvasRef],
  );

  const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (disabled) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d") ?? null;
    const point = getCanvasPoint(event);
    if (canvas === null || ctx === null || point === null) return;

    event.preventDefault();
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // Ignore capture failures on browsers without full pointer capture support
    }
    isDrawingRef.current = true;
    activePointerIdRef.current = event.pointerId;
    lastPointRef.current = point;
    lastMidPointRef.current = point;

    ctx.fillStyle = INK_COLOR;
    ctx.beginPath();
    ctx.arc(point.x, point.y, STROKE_WIDTH * 0.52, 0, Math.PI * 2);
    ctx.fill();
    onDrawnChange(true);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || activePointerIdRef.current !== event.pointerId) return;
    const ctx = canvasRef.current?.getContext("2d") ?? null;
    const point = getCanvasPoint(event);
    const prevPoint = lastPointRef.current;
    const prevMid = lastMidPointRef.current;
    if (ctx === null || point === null || prevPoint === null || prevMid === null) return;

    event.preventDefault();
    const midPoint: Point = { x: (prevPoint.x + point.x) / 2, y: (prevPoint.y + point.y) / 2 };
    prepareStroke(ctx);
    ctx.beginPath();
    ctx.moveTo(prevMid.x, prevMid.y);
    ctx.quadraticCurveTo(prevPoint.x, prevPoint.y, midPoint.x, midPoint.y);
    ctx.stroke();
    lastPointRef.current = point;
    lastMidPointRef.current = midPoint;
  };

  const finishStroke = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || activePointerIdRef.current !== event.pointerId) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d") ?? null;
    const point = getCanvasPoint(event);
    const prevMid = lastMidPointRef.current;

    if (ctx !== null && point !== null && prevMid !== null) {
      prepareStroke(ctx);
      ctx.beginPath();
      ctx.moveTo(prevMid.x, prevMid.y);
      ctx.lineTo(point.x, point.y);
      ctx.stroke();
    }
    if (canvas !== null) {
      try {
        if (canvas.hasPointerCapture(event.pointerId)) {
          canvas.releasePointerCapture(event.pointerId);
        }
      } catch {
        // Ignore release failures
      }
    }
    resetStroke();
  };

  const handleClear = () => {
    const ctx = canvasRef.current?.getContext("2d") ?? null;
    if (ctx === null) return;
    const { width, height } = logicalSizeRef.current;
    ctx.fillStyle = CANVAS_BG;
    ctx.fillRect(0, 0, width, height);
    resetStroke();
    onDrawnChange(false);
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <span className="inline-flex items-center gap-1.5 text-sm font-medium text-neutral-800">
          <PencilIcon />
          Assinatura
        </span>
        <Button
          size="sm"
          variant="ghost"
          icon={<RotateCcwIcon />}
          onClick={handleClear}
          disabled={!hasDrawn || disabled}
        >
          Limpar assinatura
        </Button>
      </div>

      <div
        className={`relative overflow-hidden rounded-lg border-2 bg-white transition-colors ${
          hasDrawn ? "border-primary-600" : "border-dashed border-neutral-300"
        }`}
      >
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
          aria-label="Área para desenhar sua assinatura"
          style={{ touchAction: "none" }}
          className="block h-[200px] w-full cursor-crosshair select-none sm:h-[220px]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-6 bottom-9 left-6 border-b border-neutral-300"
        />
        {hasDrawn ? null : (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex items-center justify-center px-4 text-center text-sm text-neutral-600"
          >
            Assine aqui com o dedo, caneta ou mouse
          </div>
        )}
      </div>
    </div>
  );
}
