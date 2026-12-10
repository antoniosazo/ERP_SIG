"use client";

/**
 * Preferencias del cromo del panel (colapso del árbol en `localStorage`, grupos
 * expandidos en memoria), expuestas como stores para `useSyncExternalStore` — así se evita
 * `setState` dentro de effects y los problemas de hidratación.
 */

const TREE_COLLAPSED = "erp-tree-collapsed";

const listeners = new Set<() => void>();
function emit() {
  for (const l of listeners) l();
}
export function subscribePanelPrefs(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

// ── Árbol colapsado (booleano) — colapsado por defecto al entrar a una empresa ──
export function getTreeCollapsed(): boolean {
  try {
    const raw = localStorage.getItem(TREE_COLLAPSED);
    return raw === null ? true : raw === "1";
  } catch {
    return true;
  }
}
export function getTreeCollapsedServer(): boolean {
  return true;
}
export function setTreeCollapsed(v: boolean) {
  try {
    localStorage.setItem(TREE_COLLAPSED, v ? "1" : "0");
  } catch {
    /* noop */
  }
  emit();
}
export function toggleTreeCollapsed() {
  setTreeCollapsed(!getTreeCollapsed());
}

// ── Grupos expandidos del árbol (mapa) ──────────────────────────────────────
// Solo en memoria: al entrar (cada carga de página) todos los grupos parten contraídos;
// lo que se abra se mantiene mientras se navega sin recargar.
const GRUPOS_VACIO: Readonly<Record<string, boolean>> = Object.freeze({});
let grupos: Record<string, boolean> = {};

try {
  localStorage.removeItem("erp-tree"); // preferencia persistente de versiones anteriores
} catch {
  /* noop (servidor o almacenamiento bloqueado) */
}

export function getGrupos(): Record<string, boolean> {
  return grupos;
}
export function getGruposServer(): Record<string, boolean> {
  return GRUPOS_VACIO as Record<string, boolean>;
}
export function setGrupo(label: string, open: boolean) {
  grupos = { ...grupos, [label]: open };
  emit();
}
