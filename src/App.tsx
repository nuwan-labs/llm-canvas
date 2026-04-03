import React, { useState, useRef, useEffect, useCallback } from "react";
import { GoogleGenAI, Type } from "@google/genai";
import katex from "katex";
import "katex/dist/katex.min.css";
import rough from "roughjs";

// ── Types ──────────────────────────────────────────────────────────────────────
type LayoutConfig = {
  relative_to?: string;
  position?: "below" | "right_of" | "left_of" | "above" | "center";
  margin?: "tight" | "medium" | "loose";
};

type ChalkAction = {
  type: "math" | "organic" | "shape" | "arrow" | "camera";
  id: string;
  latex?: string;
  prompt?: string;
  shapeType?: "rectangle" | "circle" | "line";
  from?: string;
  to?: string;
  panDirection?: "up" | "down" | "left" | "right";
  color?: string;
  layout?: LayoutConfig;
};

type TimelineBeat = {
  id: string;
  speak: string;
  actions: ChalkAction[];
};

type RenderedNode = {
  id: string;
  action: ChalkAction;
  x: number;
  y: number;
  width: number;
  height: number;
  visible: boolean;
};

// ── Schema ─────────────────────────────────────────────────────────────────────
const timelineSchema = {
  type: Type.ARRAY,
  items: {
    type: Type.OBJECT,
    properties: {
      id: { type: Type.STRING },
      speak: { type: Type.STRING, description: "Text to speak via TTS" },
      actions: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            type: { type: Type.STRING, description: "math, organic, shape, arrow, camera" },
            id: { type: Type.STRING },
            latex: { type: Type.STRING },
            prompt: { type: Type.STRING },
            shapeType: { type: Type.STRING },
            from: { type: Type.STRING },
            to: { type: Type.STRING },
            panDirection: { type: Type.STRING },
            color: { type: Type.STRING },
            layout: {
              type: Type.OBJECT,
              properties: {
                relative_to: { type: Type.STRING },
                position: { type: Type.STRING },
                margin: { type: Type.STRING }
              }
            }
          },
          required: ["type", "id"]
        }
      }
    },
    required: ["id", "speak", "actions"]
  }
};

// ── Components ─────────────────────────────────────────────────────────────────

const MathNode = ({ node }: { node: RenderedNode }) => {
  const html = katex.renderToString(node.action.latex || "", { throwOnError: false, displayMode: true });
  return (
    <div
      id={`node-${node.id}`}
      className="absolute transition-opacity duration-500"
      style={{
        left: node.x,
        top: node.y,
        opacity: node.visible ? 1 : 0,
        color: node.action.color || "white",
        fontSize: "1.5rem",
        pointerEvents: "none"
      }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
};

const OrganicNode = ({ node }: { node: RenderedNode }) => {
  const [paths, setPaths] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    let isMounted = true;
    const fetchArt = async () => {
      try {
        const apiKey = (import.meta as any).env?.VITE_GEMINI_API_KEY || process.env.GEMINI_API_KEY;
        const ai = new GoogleGenAI({ apiKey: apiKey as string });
        
        const response = await ai.models.generateContent({
          model: "gemini-3-flash-preview",
          contents: `You are an expert minimalist line-art illustrator. 
Create a simple, elegant SVG illustration of: "${node.action.prompt}".
Rules:
1. The drawing MUST be scaled to fit inside a viewBox of "0 0 200 200".
2. Use ONLY <path> elements. No circles, rects, or polygons.
3. Output multiple distinct <path d="..."> elements for different parts of the drawing.
4. Output ONLY the raw SVG code starting with <svg> and ending with </svg>. No markdown formatting, no explanation.`,
          config: { temperature: 0.7 }
        });
        
        if (!isMounted) return;
        
        const svgText = response.text || "";
        // Match both single and double quotes for the d attribute
        const dRegex = /d=["']([^"']+)["']/g;
        let match;
        const extractedPaths: string[] = [];
        
        while ((match = dRegex.exec(svgText)) !== null) {
          if (match[1].trim().length > 0) {
            extractedPaths.push(match[1].trim());
          }
        }
        
        if (extractedPaths.length === 0) {
          setError(true);
        } else {
          setPaths(extractedPaths);
        }
        setLoading(false);
      } catch (e) {
        console.error("Failed to generate organic art", e);
        if (isMounted) {
          setError(true);
          setLoading(false);
        }
      }
    };
    
    if (node.action.prompt) {
      fetchArt();
    } else {
      setLoading(false);
      setError(true);
    }
    
    return () => { isMounted = false; };
  }, [node.action.prompt]);

  useEffect(() => {
    if (!loading && !error && paths.length > 0 && svgRef.current && node.visible) {
      const svg = svgRef.current;
      while (svg.firstChild) svg.removeChild(svg.firstChild);
      const rc = rough.svg(svg);
      
      // 1. Measure lengths of all paths
      const measuredPaths = paths.map(d => {
        const tempPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
        tempPath.setAttribute("d", d);
        svg.appendChild(tempPath);
        const length = tempPath.getTotalLength();
        svg.removeChild(tempPath);
        return { d, length };
      });

      // 2. Sort by length descending (longest first = skeleton)
      measuredPaths.sort((a, b) => b.length - a.length);

      // 3. Render with VCoT phases (Algorithmic Sketching)
      measuredPaths.forEach((item, i) => {
        const percentile = i / measuredPaths.length;
        let opacity = 0.4;
        let strokeWidth = 1.5;
        let delay = i * 0.1; // Base sequential delay

        if (percentile > 0.7) {
          // Phase 3: Details (Shortest paths)
          opacity = 0.9;
          strokeWidth = 2.5;
          delay = (measuredPaths.length * 0.7) * 0.1 + (i - measuredPaths.length * 0.7) * 0.05;
        } else if (percentile > 0.3) {
          // Phase 2: Structure (Medium paths)
          opacity = 0.7;
          strokeWidth = 2.0;
        }

        try {
          const pathNode = rc.path(item.d, {
            stroke: node.action.color || "#88c0d0",
            strokeWidth: strokeWidth,
            roughness: 1.5,
            bowing: 1,
          });
          
          svg.appendChild(pathNode); // Append FIRST so getTotalLength works
          
          const pathElements = pathNode.querySelectorAll('path');
          pathElements.forEach(p => {
            const length = p.getTotalLength();
            p.style.strokeDasharray = `${length}`;
            p.style.strokeDashoffset = `${length}`;
            p.style.opacity = `${opacity}`;
            p.style.animation = `drawPath 1.5s ease-out forwards`;
            p.style.animationDelay = `${delay}s`;
          });
        } catch (e) {
          console.warn("Rough.js failed to parse path:", item.d);
        }
      });
    }
  }, [loading, error, paths, node.action.color, node.visible]);

  return (
    <div
      id={`node-${node.id}`}
      className="absolute transition-opacity duration-500 flex flex-col items-center justify-center"
      style={{
        left: node.x,
        top: node.y,
        width: node.width,
        height: node.height,
        opacity: node.visible ? 1 : 0,
        pointerEvents: "none"
      }}
    >
      {loading ? (
        <div className="text-xs text-cyan-700/50 animate-pulse font-mono tracking-widest uppercase border border-cyan-900/30 p-4 rounded-lg">
          [Sketching {node.action.prompt}...]
        </div>
      ) : error ? (
        <div className="text-xs text-red-500/50 font-mono tracking-widest uppercase border border-red-900/30 p-4 rounded-lg">
          [Failed to draw: {node.action.prompt}]
        </div>
      ) : (
        <>
          <svg ref={svgRef} viewBox="0 0 200 200" className="w-full h-full overflow-visible drop-shadow-md" />
          <div className="mt-2 text-[10px] text-slate-500 uppercase tracking-widest font-mono bg-[#1e1e1e]/80 px-2 py-1 rounded">
            {node.action.prompt}
          </div>
        </>
      )}
    </div>
  );
};

const ArrowLayer = ({ nodes, arrows }: { nodes: Map<string, RenderedNode>, arrows: ChalkAction[] }) => {
  const svgRef = useRef<SVGSVGElement>(null);
  
  useEffect(() => {
    if (!svgRef.current) return;
    const svg = svgRef.current;
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    
    const rc = rough.svg(svg);
    arrows.forEach(arrow => {
      const fromNode = nodes.get(arrow.from!);
      const toNode = nodes.get(arrow.to!);
      if (fromNode && toNode && fromNode.visible && toNode.visible) {
        const cx1 = fromNode.x + fromNode.width / 2;
        const cy1 = fromNode.y + fromNode.height / 2;
        const cx2 = toNode.x + toNode.width / 2;
        const cy2 = toNode.y + toNode.height / 2;
        
        if (cx1 === cx2 && cy1 === cy2) return;

        // Bounding box intersection for fromNode
        const w1 = fromNode.width / 2 + 10;
        const h1 = fromNode.height / 2 + 10;
        const dx = cx2 - cx1;
        const dy = cy2 - cy1;
        const absDx = Math.abs(dx);
        const absDy = Math.abs(dy);
        
        let x1 = cx1, y1 = cy1;
        if (absDx * h1 > absDy * w1) {
            x1 = cx1 + Math.sign(dx) * w1;
            y1 = cy1 + dy * (w1 / absDx);
        } else {
            x1 = cx1 + dx * (h1 / absDy);
            y1 = cy1 + Math.sign(dy) * h1;
        }

        // Bounding box intersection for toNode
        const w2 = toNode.width / 2 + 15; // slightly more padding for the arrowhead
        const h2 = toNode.height / 2 + 15;
        let x2 = cx2, y2 = cy2;
        if (absDx * h2 > absDy * w2) {
            x2 = cx2 - Math.sign(dx) * w2;
            y2 = cy2 - dy * (w2 / absDx);
        } else {
            x2 = cx2 - dx * (h2 / absDy);
            y2 = cy2 - Math.sign(dy) * h2;
        }

        const dist = Math.sqrt(Math.pow(x2 - x1, 2) + Math.pow(y2 - y1, 2));
        // Filter out arrows that are too short, too long (spanning the board randomly), or invalid
        if (dist < 10 || dist > 600 || isNaN(x1) || isNaN(x2)) return;

        const color = arrow.color || "#facc15"; // Tailwind yellow-400
        
        // Draw curved line for more organic feel
        const midX = (x1 + x2) / 2;
        const midY = (y1 + y2) / 2;
        const offset = Math.min(dist * 0.15, 40); 
        const angle = Math.atan2(y2 - y1, x2 - x1);
        const cpX = midX + offset * Math.cos(angle - Math.PI/2);
        const cpY = midY + offset * Math.sin(angle - Math.PI/2);

        const path = rc.curve([[x1, y1], [cpX, cpY], [x2, y2]], {
          stroke: color,
          strokeWidth: 2,
          roughness: 1.5,
          bowing: 2
        });
        
        // Calculate angle at the end of the curve for the arrowhead
        const endAngle = Math.atan2(y2 - cpY, x2 - cpX);
        const arrowSize = 15;
        const a1 = endAngle - Math.PI / 6;
        const a2 = endAngle + Math.PI / 6;
        
        const arrowHead1 = rc.line(x2, y2, x2 - arrowSize * Math.cos(a1), y2 - arrowSize * Math.sin(a1), {
          stroke: color,
          strokeWidth: 2,
          roughness: 1
        });
        const arrowHead2 = rc.line(x2, y2, x2 - arrowSize * Math.cos(a2), y2 - arrowSize * Math.sin(a2), {
          stroke: color,
          strokeWidth: 2,
          roughness: 1
        });

        const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
        g.appendChild(path);
        g.appendChild(arrowHead1);
        g.appendChild(arrowHead2);
        
        g.style.opacity = "0";
        g.style.animation = `fadeIn 1s ease-out forwards`;
        
        svg.appendChild(g);
      }
    });
  }, [nodes, arrows]);

  return (
    <svg ref={svgRef} className="absolute inset-0 w-full h-full pointer-events-none" style={{ overflow: 'visible' }} />
  );
};

// ── Main App ───────────────────────────────────────────────────────────────────

export default function App() {
  const [concept, setConcept] = useState("");
  const [status, setStatus] = useState("idle"); // idle, thinking, teaching
  const [nodes, setNodes] = useState<Map<string, RenderedNode>>(new Map());
  const [arrows, setArrows] = useState<ChalkAction[]>([]);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  
  const [userPan, setUserPan] = useState({ x: 0, y: 0 });
  const userPanRef = useRef({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [isSnappingBack, setIsSnappingBack] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });

  const updateUserPan = (newPan: { x: number, y: number }) => {
    setUserPan(newPan);
    userPanRef.current = newPan;
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return; // Only left click
    setIsSnappingBack(false);
    setIsDragging(true);
    setDragStart({ x: e.clientX - userPan.x, y: e.clientY - userPan.y });
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (isDragging) {
      updateUserPan({
        x: e.clientX - dragStart.x,
        y: e.clientY - dragStart.y
      });
    }
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    setIsDragging(false);
    (e.target as HTMLElement).releasePointerCapture(e.pointerId);
  };

  const handleWheel = (e: React.WheelEvent) => {
    setIsSnappingBack(false);
    updateUserPan({
      x: userPanRef.current.x - e.deltaX,
      y: userPanRef.current.y - e.deltaY
    });
  };

  const [currentSubtitle, setCurrentSubtitle] = useState("");
  
  const boardRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef(false);

  // Layout Engine
  const calculateLayout = (action: ChalkAction, currentNodes: Map<string, RenderedNode>, currentPan: {x: number, y: number}): RenderedNode => {
    let x = window.innerWidth / 2 - 100 - currentPan.x; // Default centerish relative to pan
    let y = window.innerHeight / 2 - 100 - currentPan.y;
    let width = action.type === "organic" ? 200 : 150; // Estimated widths
    let height = action.type === "organic" ? 200 : 50;

    if (action.layout?.relative_to) {
      const relNode = currentNodes.get(action.layout.relative_to);
      if (relNode) {
        const margin = action.layout.margin === "loose" ? 200 : action.layout.margin === "tight" ? 50 : 100;
        if (action.layout.position === "below") {
          x = relNode.x + (relNode.width - width) / 2;
          y = relNode.y + relNode.height + margin;
        } else if (action.layout.position === "right_of") {
          x = relNode.x + relNode.width + margin;
          y = relNode.y + (relNode.height - height) / 2;
        } else if (action.layout.position === "left_of") {
          x = relNode.x - width - margin;
          y = relNode.y + (relNode.height - height) / 2;
        } else if (action.layout.position === "above") {
          x = relNode.x + (relNode.width - width) / 2;
          y = relNode.y - height - margin;
        }
      }
    } else if (currentNodes.size > 0) {
      // Fallback: place below the lowest node to prevent overlap
      let maxY = -Infinity;
      let maxX = x;
      currentNodes.forEach(node => {
        if (node.y + node.height > maxY) {
          maxY = node.y + node.height;
          maxX = node.x;
        }
      });
      if (maxY !== -Infinity) {
        y = maxY + 50;
        x = maxX;
      }
    }

    return {
      id: action.id,
      action,
      x,
      y,
      width,
      height,
      visible: false // Start invisible for animation
    };
  };

  const playLesson = async (timeline: TimelineBeat[]) => {
    setStatus("teaching");
    
    // PRE-CALCULATE ALL LAYOUTS
    const allNodes = new Map<string, RenderedNode>();
    const allArrows: ChalkAction[] = [];
    let simPan = { x: 0, y: 0 };
    
    for (const beat of timeline) {
      for (const action of beat.actions) {
        if (action.type === "arrow") {
          allArrows.push(action);
        } else if (action.type === "camera") {
          const shift = 300;
          simPan = {
            x: simPan.x + (action.panDirection === "right" ? -shift : action.panDirection === "left" ? shift : 0),
            y: simPan.y + (action.panDirection === "down" ? -shift : action.panDirection === "up" ? shift : 0)
          };
        } else {
          const node = calculateLayout(action, allNodes, simPan);
          allNodes.set(node.id, node);
        }
      }
    }

    // Mount all nodes immediately (hidden) so they start fetching SVGs in the background
    setNodes(allNodes);
    setArrows(allArrows);

    // Now play the timeline
    let currentPan = { x: 0, y: 0 }; // Reset pan for playback
    setPan(currentPan);

    for (const beat of timeline) {
      if (abortRef.current) break;

      setCurrentSubtitle(beat.speak);
      
      // Handle camera pan for this beat
      let targetPan = { ...currentPan };
      let explicitPan = false;
      for (const action of beat.actions) {
        if (action.type === "camera") {
          explicitPan = true;
          const shift = 300;
          targetPan = {
            x: targetPan.x + (action.panDirection === "right" ? -shift : action.panDirection === "left" ? shift : 0),
            y: targetPan.y + (action.panDirection === "down" ? -shift : action.panDirection === "up" ? shift : 0)
          };
        }
      }

      // Make nodes for this beat visible and auto-pan if needed
      let didAutoPan = explicitPan;
      setNodes(prevNodes => {
        const nextNodes = new Map(prevNodes);
        for (const action of beat.actions) {
          if (nextNodes.has(action.id)) {
            const node = nextNodes.get(action.id)!;
            nextNodes.set(action.id, { ...node, visible: true });
            
            // Auto-pan logic to ensure node is visible
            const totalPanX = targetPan.x + userPanRef.current.x;
            const totalPanY = targetPan.y + userPanRef.current.y;

            const viewportTop = -totalPanY;
            const viewportBottom = -totalPanY + window.innerHeight;
            const viewportLeft = -totalPanX;
            const viewportRight = -totalPanX + window.innerWidth;
            
            const padding = 150;
            let isOffscreen = false;

            if (node.y + node.height + padding > viewportBottom ||
                node.y < viewportTop + padding ||
                node.x + node.width + padding > viewportRight ||
                node.x < viewportLeft + padding) {
                isOffscreen = true;
            }

            if (isOffscreen) {
              didAutoPan = true;
              
              // Recalculate targetPan assuming userPan is 0
              if (node.y + node.height + padding > -targetPan.y + window.innerHeight) {
                targetPan.y = -(node.y + node.height + padding - window.innerHeight);
              }
              if (node.y < -targetPan.y + padding) {
                targetPan.y = -(node.y - padding);
              }
              if (node.x + node.width + padding > -targetPan.x + window.innerWidth) {
                targetPan.x = -(node.x + node.width + padding - window.innerWidth);
              }
              if (node.x < -targetPan.x + padding) {
                targetPan.x = -(node.x - padding);
              }
            }
          }
        }
        return nextNodes;
      });

      if (didAutoPan) {
        setIsSnappingBack(true);
        updateUserPan({ x: 0, y: 0 });
        setIsDragging(false);
        setTimeout(() => setIsSnappingBack(false), 1000);
      }

      if (targetPan.x !== currentPan.x || targetPan.y !== currentPan.y) {
        currentPan = targetPan;
        setPan(currentPan);
      }

      // Speak
      if (beat.speak && "speechSynthesis" in window) {
        await new Promise<void>((resolve) => {
          const utterance = new SpeechSynthesisUtterance(beat.speak);
          utterance.rate = 1.0;
          utterance.pitch = 1.0;
          utterance.onend = () => resolve();
          utterance.onerror = () => resolve(); // skip on error
          window.speechSynthesis.speak(utterance);
        });
      } else {
        await new Promise(r => setTimeout(r, beat.speak.length * 50));
      }
      
      await new Promise(r => setTimeout(r, 500)); // Pause between beats
    }
    
    if (!abortRef.current) {
      setStatus("idle");
      setCurrentSubtitle("Lesson complete.");
    }
  };

  const handleTeach = async () => {
    if (!concept.trim()) return;
    if (status !== "idle") {
      abortRef.current = true;
      window.speechSynthesis.cancel();
      setStatus("idle");
      return;
    }

    abortRef.current = false;
    setStatus("thinking");
    setNodes(new Map());
    setArrows([]);
    setPan({ x: 0, y: 0 });
    setCurrentSubtitle("Formulating lesson plan...");

    try {
      const apiKey = (import.meta as any).env?.VITE_GEMINI_API_KEY || process.env.GEMINI_API_KEY;
      const ai = new GoogleGenAI({ apiKey: apiKey as string });
      
      const response = await ai.models.generateContent({
        model: "gemini-3.1-pro-preview",
        contents: `The student wants to learn about: "${concept}". 
Create a highly pedagogical, step-by-step chalkboard lesson.
Use the 'speak' field to explain concepts like Sal Khan.
Use 'actions' to draw math equations, organic diagrams, and arrows connecting them.
Use 'layout' to position things relative to each other (e.g., below, right_of, left_of, above).
CRITICAL SPATIAL REASONING: You are a human teacher standing at a large 2D chalkboard. Think in 2D space! Do not just stack everything 'below' the previous item like a waterfall. 
- Build mind maps, flowcharts, and diagrams that spread out organically both horizontally and vertically.
- Branch out using 'right_of' and 'left_of' to show progressions, parallel ideas, or related concepts.
- Use 'above' and 'below' to show hierarchies, details, or steps.
- If a concept loops back or connects to an earlier one, use spatial reasoning to physically close the loop on the board.
- Group related ideas together spatially.
If you run out of space, use a 'camera' action to pan down or right.
IMPORTANT FOR ARROWS: Only draw arrows between nodes that are explicitly placed immediately next to each other using 'relative_to'. NEVER draw long arrows connecting distant concepts. Keep the board clean.`,
        config: {
          systemInstruction: "You are the Semantic Chalkboard Engine. You output JSON timelines of pedagogical beats. Never output raw coordinates. Use topological layout (relative_to, position).",
          responseMimeType: "application/json",
          responseSchema: timelineSchema,
          temperature: 0.7
        }
      });

      const timeline: TimelineBeat[] = JSON.parse(response.text || "[]");
      await playLesson(timeline);

    } catch (e: any) {
      console.error(e);
      setCurrentSubtitle(`Error: ${e.message}`);
      setStatus("idle");
    }
  };

  return (
    <div className="min-h-screen bg-[#1e1e1e] overflow-hidden font-sans text-slate-200 flex flex-col">
      {/* Header */}
      <div className="absolute top-0 left-0 right-0 p-6 z-50 flex justify-between items-center pointer-events-none">
        <h1 className="font-serif italic text-2xl text-slate-300">Semantic Chalkboard</h1>
        <div className="flex items-center gap-4 pointer-events-auto">
          <input 
            className="bg-black/30 border border-slate-600 rounded-full px-6 py-2 text-sm outline-none focus:border-cyan-500 transition-colors w-80"
            placeholder="What do you want to learn?"
            value={concept}
            onChange={e => setConcept(e.target.value)}
            onKeyDown={e => e.key === "Enter" && handleTeach()}
          />
          <button 
            className="bg-cyan-900/50 hover:bg-cyan-800/80 border border-cyan-700 text-cyan-100 px-6 py-2 rounded-full text-sm font-medium transition-colors"
            onClick={handleTeach}
          >
            {status === "idle" ? "Teach Me" : "Stop"}
          </button>
        </div>
      </div>

      {/* Infinite Canvas */}
      <div 
        className="flex-1 relative w-full h-full touch-none cursor-grab active:cursor-grabbing"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={handleWheel}
      >
        {/* Chalkboard Background Texture */}
        <div className="absolute inset-0 opacity-20 pointer-events-none" 
             style={{ backgroundImage: 'url("data:image/svg+xml,%3Csvg viewBox=%220 0 200 200%22 xmlns=%22http://www.w3.org/2000/svg%22%3E%3Cfilter id=%22noiseFilter%22%3E%3CfeTurbulence type=%22fractalNoise%22 baseFrequency=%220.65%22 numOctaves=%223%22 stitchTiles=%22stitch%22/%3E%3C/filter%3E%3Crect width=%22100%25%22 height=%22100%25%22 filter=%22url(%23noiseFilter)%22/%3E%3C/svg%3E")' }}>
        </div>

        {/* Camera Panning Container */}
        <div 
          className={`absolute inset-0 ${isSnappingBack ? 'transition-transform duration-1000 ease-in-out' : ''}`}
          style={{ transform: `translate(${userPan.x}px, ${userPan.y}px)` }}
        >
          <div 
            ref={boardRef}
            className="absolute inset-0 transition-transform duration-1000 ease-in-out"
            style={{ transform: `translate(${pan.x}px, ${pan.y}px)` }}
          >
            {Array.from(nodes.values()).map(node => {
              if (node.action.type === "math") return <MathNode key={node.id} node={node} />;
              if (node.action.type === "organic") return <OrganicNode key={node.id} node={node} />;
              return null;
            })}
            <ArrowLayer nodes={nodes} arrows={arrows} />
          </div>
        </div>
      </div>

      {/* Subtitles / TTS Display */}
      <div className="absolute bottom-12 left-0 right-0 flex justify-center pointer-events-none z-50">
        <div className="max-w-3xl bg-black/60 backdrop-blur-md border border-white/10 px-8 py-4 rounded-2xl text-center">
          <p className="text-xl font-medium text-white/90 leading-relaxed">
            {currentSubtitle || "Ready to begin."}
          </p>
        </div>
      </div>
    </div>
  );
}
