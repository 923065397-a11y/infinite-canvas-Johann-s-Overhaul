import { useEffect, useState, type CSSProperties, type MouseEvent, type PointerEvent } from "react";
import { LoaderCircle, Maximize2, MessageSquare, Play, Square, X } from "lucide-react";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@infinite-canvas/plugin-sdk/ui/tooltip";
import { toast } from "sonner";
import type { CanvasNodeContentProps, CanvasNodePanelProps } from "@infinite-canvas/plugin-sdk";
import { canvasApply, nodeGenerate, nodeStop } from "@infinite-canvas/plugin-sdk/builtin";
import type { CanvasGenerationMode, CanvasNodeMetadata } from "@infinite-canvas/shared/canvas/schema/canvas";
import { getPluginErrorMessage } from "@infinite-canvas/shared/plugins";
import { ModelPicker } from "@workbench/components/model-picker";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { canvasThemes } from "@workbench/lib/canvas-theme";
import { audioConfigPatch, buildGenerationConfig, videoConfigPatch } from "@workbench/lib/canvas/canvas-generation-helpers";
import { buildNodeMentionReferences } from "@workbench/lib/canvas/canvas-resource-references";
import { isNodeGenerationStopped } from "@workbench/lib/canvas/confirm-node-stop";
import { hostActions } from "@workbench/lib/canvas/host-actions";
import { useConfigStore, useEffectiveConfig } from "@workbench/stores/use-config-store";
import { useThemeStore } from "@workbench/stores/use-theme-store";
import { CanvasAudioSettingsPopover } from "../canvas-audio-settings-popover";
import { CanvasDialog } from "../canvas-dialog";
import { CanvasImageSettingsPopover } from "../canvas-image-settings-popover";
import { buildNodeGenerationInputs } from "../canvas-node-generation";
import { CanvasNodeReferenceBar } from "../canvas-node-reference-bar";
import { CanvasPromptChipInput } from "../canvas-prompt-chip-input";
import { CanvasPromptLibrary } from "../canvas-prompt-library";
import { CanvasSegments } from "../canvas-segments";
import { CanvasTextSettingsPopover } from "../canvas-text-settings-popover";
import { CanvasVideoSettingsPopover } from "../canvas-video-settings-popover";

const MODE_OPTIONS: { value: CanvasGenerationMode; label: string }[] = [
    { value: "image", label: "图片" },
    { value: "text", label: "文本" },
    { value: "video", label: "视频" },
    { value: "audio", label: "音频" },
];

const stopDrag = (event: MouseEvent | PointerEvent) => event.stopPropagation();

function reportCommandError(scopeSignal: AbortSignal) {
    return (error: unknown) => {
        if (!scopeSignal.aborted) void toast.error(getPluginErrorMessage(error), workbenchMessageOptions.error);
    };
}

function summarizeConfigInputs(nodeId: string, ctx: CanvasNodeContentProps["ctx"]) {
    const inputs = buildNodeGenerationInputs(nodeId, ctx.getNodes(), ctx.getConnections(), "render", ctx.scope);
    const flat = inputs.flatMap((input) => (input.type === "group" ? input.children : [input]));
    return {
        textCount: flat.filter((item) => item.type === "text").length,
        imageCount: flat.filter((item) => item.type === "image").length,
        videoCount: flat.filter((item) => item.type === "video").length,
        audioCount: flat.filter((item) => item.type === "audio").length,
    };
}

function formatConfigPromptSummary(value: string) {
    const plain = value.replace(/@\[node:((?:\\[\s\S]|[^\\\]])+)\]/g, "@引用").trim();
    return plain || "点击输入提示词，支持 @ 引用上游节点";
}

export function ConfigContent({ ctx }: CanvasNodeContentProps) {
    const { node, isGenerating: isRunning } = ctx;
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const globalConfig = useEffectiveConfig();
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const mode: CanvasGenerationMode = node.metadata?.generationMode || "image";
    const config = buildGenerationConfig(globalConfig, node, mode);
    const summary = summarizeConfigInputs(node.id, ctx);
    const rawPrompt = node.metadata?.composerContent ?? node.metadata?.prompt ?? "";
    const hasAnyInput = Boolean(summary.textCount || summary.imageCount || summary.videoCount || summary.audioCount);
    const canGenerate = Boolean(rawPrompt.trim()) || (mode === "audio" ? summary.textCount > 0 : hasAnyInput);
    const report = reportCommandError(ctx.scope.signal);

    const updateMetadata = (patch: Partial<CanvasNodeMetadata>) => {
        void ctx.commands.execute(canvasApply, { ops: [{ type: "update_node", id: node.id, metadata: patch }] }, { scope: ctx.scope }).catch(report);
    };

    const submitOrStop = () => {
        if (isRunning) {
            void ctx.commands.execute(nodeStop, { nodeId: node.id, confirm: true }, { scope: ctx.scope }).catch(report);
            return;
        }
        if (!canGenerate) return;
        void ctx.commands.execute(nodeGenerate, { nodeId: node.id, mode, prompt: rawPrompt }, { scope: ctx.scope }).catch((error) => {
            if (!isNodeGenerationStopped(error)) report(error);
        });
    };

    const chipStyle: CSSProperties = { background: theme.toolbar.activeBg, borderColor: theme.toolbar.border, color: theme.node.text };

    return (
        <div
            className="flex h-full w-full cursor-move flex-col px-3 pb-3 pt-4 text-sm"
            style={{ color: theme.node.text }}
            onWheel={(event) => event.stopPropagation()}
        >
            <div className="mb-2 flex items-center justify-between gap-2">
                <div className="shrink-0 text-xs font-semibold">生成配置</div>
                <div className="shrink-0 cursor-default" onMouseDown={stopDrag} onPointerDown={stopDrag}>
                    <CanvasSegments<CanvasGenerationMode>
                        label="生成模式"
                        compact
                        value={mode}
                        options={MODE_OPTIONS}
                        onChange={(generationMode) => updateMetadata({ generationMode })}
                    />
                </div>
            </div>

            <div className="mb-2 flex flex-wrap items-center gap-1 text-[11px]">
                <InputChip label="文本" count={summary.textCount} style={chipStyle} />
                <InputChip label="图片" count={summary.imageCount} style={chipStyle} />
                <InputChip label="视频" count={summary.videoCount} style={chipStyle} />
                <InputChip label="音频" count={summary.audioCount} style={chipStyle} />
                <button
                    type="button"
                    className="ml-auto inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition hover:opacity-80"
                    style={chipStyle}
                    onMouseDown={stopDrag}
                    onPointerDown={stopDrag}
                    onClick={() => void hostActions.nodeTogglePanel({ nodeId: node.id }, ctx.scope.signal).catch(report)}
                >
                    <MessageSquare className="size-3" />
                    <span>提示词</span>
                </button>
            </div>

            <button
                type="button"
                className="mb-2 truncate rounded-lg border px-2.5 py-1.5 text-left text-xs transition hover:opacity-85"
                style={{ background: theme.node.fill, borderColor: theme.toolbar.border, color: rawPrompt.trim() ? theme.node.text : theme.node.muted }}
                title={rawPrompt.trim() ? formatConfigPromptSummary(rawPrompt) : "打开提示词编排面板"}
                onMouseDown={stopDrag}
                onPointerDown={stopDrag}
                onClick={() => void hostActions.nodeTogglePanel({ nodeId: node.id }, ctx.scope.signal).catch(report)}
            >
                {formatConfigPromptSummary(rawPrompt)}
            </button>

            <div
                className="mb-2 grid min-w-0 cursor-default grid-cols-[minmax(0,1fr)_136px] items-center gap-1.5"
                onMouseDown={stopDrag}
                onPointerDown={stopDrag}
            >
                <ModelPicker
                    className="h-9 max-w-full"
                    config={config}
                    value={config.model}
                    onChange={(model) => updateMetadata({ model })}
                    capability={mode}
                    onMissingConfig={() => openConfigDialog(true)}
                    fullWidth
                />
                {mode === "video" ? (
                    <CanvasVideoSettingsPopover config={config} placement="topRight" buttonClassName="!h-9 !w-full !justify-start !rounded-lg !px-2" onConfigChange={(key, value) => updateMetadata(videoConfigPatch(key, value))} />
                ) : mode === "image" ? (
                    <CanvasImageSettingsPopover config={config} placement="topRight" buttonClassName="!h-9 !w-full !justify-start !rounded-lg !px-2" onConfigChange={(key, value) => updateMetadata(key === "count" ? { count: Number(value) || 1 } : { [key]: value })} onMissingConfig={() => openConfigDialog(true)} />
                ) : mode === "audio" ? (
                    <CanvasAudioSettingsPopover config={config} placement="topRight" buttonClassName="!h-9 !w-full !justify-start !rounded-lg !px-2" onConfigChange={(key, value) => updateMetadata(audioConfigPatch(key, value))} />
                ) : (
                    <CanvasTextSettingsPopover config={config} count={node.metadata?.textCount || 1} placement="topRight" buttonClassName="!h-9 !w-full !justify-start !rounded-lg !px-2" onConfigChange={(_, value) => updateMetadata({ reasoningEffort: value })} onCountChange={(textCount) => updateMetadata({ textCount })} />
                )}
            </div>

            <div className="mt-auto" onMouseDown={stopDrag} onPointerDown={stopDrag}>
                <Button
                    type="button"
                    variant={isRunning ? "destructive" : "default"}
                    className="h-9 w-full rounded-lg"
                    disabled={!isRunning && !canGenerate}
                    onClick={submitOrStop}
                >
                    <span className="inline-flex items-center gap-1.5">
                        {isRunning ? (
                            <>
                                <LoaderCircle className="size-4 animate-spin" />
                                <Square className="size-3.5 fill-current" />
                                <span className="text-xs font-medium">停止</span>
                            </>
                        ) : (
                            <>
                                <Play className="size-4" />
                                <span className="text-xs font-medium">生成</span>
                            </>
                        )}
                    </span>
                </Button>
            </div>
        </div>
    );
}

function InputChip({ label, count, style }: { label: string; count: number; style: CSSProperties }) {
    return (
        <div className="inline-flex h-6 items-center gap-1 rounded-md border px-1.5" style={style}>
            <span className="opacity-75">{label}</span>
            <span className="font-semibold">{count}</span>
        </div>
    );
}

export function ConfigPanel({ ctx, onClose }: CanvasNodePanelProps) {
    const { node, isGenerating: isRunning } = ctx;
    const projectScope = ctx.scope;
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const mode: CanvasGenerationMode = node.metadata?.generationMode || "image";
    const nodes = ctx.getNodes();
    const connectedNodes = ctx.getUpstream();
    const mentionReferences = buildNodeMentionReferences(node, nodes, ctx.getConnections(), projectScope);
    const [prompt, setPrompt] = useState(node.metadata?.composerContent ?? node.metadata?.prompt ?? "");
    const [expanded, setExpanded] = useState(false);
    const report = reportCommandError(projectScope.signal);

    useEffect(() => {
        setPrompt(node.metadata?.composerContent ?? node.metadata?.prompt ?? "");
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [node.id]);

    const updatePrompt = (value: string) => {
        setPrompt(value);
        void ctx.commands.execute(canvasApply, { ops: [{ type: "update_node", id: node.id, metadata: { composerContent: value } }] }, { scope: projectScope }).catch(report);
    };

    const disconnectReference = (fromNodeId: string, toNodeId: string) => {
        const ids = ctx.getConnections().filter((edge) => edge.fromNodeId === fromNodeId && edge.toNodeId === toNodeId).map((edge) => edge.id);
        if (!ids.length) return;
        void ctx.commands.execute(canvasApply, { ops: [{ type: "delete_connections", ids }] }, { scope: projectScope }).catch(report);
    };

    const startSelection = (nodeId: string) => {
        void hostActions.nodeSelectReferences({ nodeId }, projectScope.signal).catch(report);
    };

    const canGenerate = Boolean(prompt.trim()) || (mode === "audio" ? mentionReferences.some((item) => item.kind === "text") : mentionReferences.length > 0);
    const submit = () => {
        if (isRunning || !canGenerate) return;
        void ctx.commands.execute(nodeGenerate, { nodeId: node.id, mode, prompt }, { scope: projectScope }).catch((error) => {
            if (!isNodeGenerationStopped(error)) report(error);
        });
    };

    return (
        <div
            data-canvas-no-zoom
            className="rounded-2xl border p-3 shadow-2xl backdrop-blur"
            style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.node.text }}
            onMouseDown={stopDrag}
            onPointerDown={stopDrag}
            onWheel={(event) => event.stopPropagation()}
        >
            <div className="mb-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                    <span className="text-xs font-semibold">提示词与参考编排</span>
                    <Tooltip>
                        <TooltipTrigger asChild>
                            <Button type="button" variant="ghost" size="icon-sm" className="rounded-full" style={{ color: theme.node.text }} onClick={() => setExpanded(true)} aria-label="放大编辑">
                                <Maximize2 className="size-3.5" />
                            </Button>
                        </TooltipTrigger>
                        <TooltipContent>放大编辑</TooltipContent>
                    </Tooltip>
                    <CanvasPromptLibrary onSelect={updatePrompt} />
                </div>
                <Button type="button" variant="ghost" size="icon-sm" className="rounded-full" style={{ color: theme.node.muted }} onClick={onClose} aria-label="关闭编排面板">
                    <X className="size-4" />
                </Button>
            </div>

            <CanvasNodeReferenceBar
                nodeId={node.id}
                scope={projectScope}
                nodes={nodes}
                connectedNodes={connectedNodes}
                onDisconnect={disconnectReference}
                onStartSelection={startSelection}
            />

            <CanvasPromptChipInput
                tokenMode="node"
                value={prompt}
                references={mentionReferences}
                onChange={updatePrompt}
                onSubmit={submit}
                className="thin-scrollbar h-36 w-full cursor-text resize-none rounded-xl border px-3 py-2 text-sm leading-5 outline-none"
                style={{ background: theme.node.fill, borderColor: theme.toolbar.border, color: theme.node.text }}
                placeholder="输入提示词，输入 @ 可插入已连接的上游参考节点"
            />

            <div className="mt-2 flex items-center justify-between gap-2">
                <span className="text-[11px]" style={{ color: theme.node.muted }}>
                    支持 @ 引用已连接节点，在卡片内配置模型与参数并点击生成
                </span>
                <Button
                    type="button"
                    size="sm"
                    variant={isRunning ? "destructive" : "default"}
                    className="h-8 shrink-0 rounded-full px-3"
                    disabled={!isRunning && !canGenerate}
                    onClick={() => (isRunning ? void ctx.commands.execute(nodeStop, { nodeId: node.id, confirm: true }, { scope: projectScope }).catch(report) : submit())}
                >
                    {isRunning ? "停止" : "生成"}
                </Button>
            </div>

            <CanvasDialog title="编辑提示词" open={expanded} width={760} onClose={() => setExpanded(false)}>
                <div data-canvas-no-zoom className="pt-2" onWheelCapture={(event) => event.stopPropagation()}>
                    <CanvasNodeReferenceBar
                        nodeId={node.id}
                        scope={projectScope}
                        nodes={nodes}
                        connectedNodes={connectedNodes}
                        onDisconnect={disconnectReference}
                        onStartSelection={(targetId) => { setExpanded(false); startSelection(targetId); }}
                    />
                    <CanvasPromptChipInput
                        tokenMode="node"
                        value={prompt}
                        references={mentionReferences}
                        onChange={updatePrompt}
                        className="thin-scrollbar h-[52dvh] min-h-80 w-full cursor-text overflow-y-auto rounded-xl border p-4 text-[15px] leading-6 outline-none"
                        style={{ background: "transparent", borderColor: theme.toolbar.border, color: theme.node.text }}
                        placeholder="输入提示词，输入 @ 可插入已连接的上游参考节点"
                    />
                </div>
            </CanvasDialog>
        </div>
    );
}
