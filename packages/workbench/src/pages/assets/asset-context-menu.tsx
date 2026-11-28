import { useEffect, useRef } from "react";

export type AssetContextMenuItem =
    | { label: string; run: () => void; danger?: boolean; disabled?: boolean }
    | { separator: true };

export function AssetContextMenuView({
    x,
    y,
    items,
    onClose,
}: {
    x: number;
    y: number;
    items: AssetContextMenuItem[];
    onClose: () => void;
}) {
    const menuRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const close = () => onClose();
        const keydown = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
        window.addEventListener("pointerdown", close);
        window.addEventListener("blur", close);
        window.addEventListener("keydown", keydown);
        window.addEventListener("scroll", close, true);
        menuRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
        return () => {
            window.removeEventListener("pointerdown", close);
            window.removeEventListener("blur", close);
            window.removeEventListener("keydown", keydown);
            window.removeEventListener("scroll", close, true);
        };
    }, [onClose]);

    return (
        <div ref={menuRef} role="menu" className="asset-context-menu" style={{ left: x, top: y }} onPointerDown={(event) => event.stopPropagation()}>
            {items.map((item, index) => "separator" in item
                ? <div key={`separator-${index}`} role="separator" className="asset-context-menu-separator" />
                : <button key={item.label} type="button" role="menuitem" disabled={item.disabled}
                    className={item.danger ? "asset-context-menu-danger" : undefined}
                    onClick={() => { if (!item.disabled) { onClose(); item.run(); } }}>
                    {item.label}
                </button>)}
        </div>
    );
}
