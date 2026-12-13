import {
  BarChart3Icon,
  BookOpenIcon,
  FilePlus2Icon,
  Building2Icon,
  CalendarDaysIcon,
  CoinsIcon,
  FileTextIcon,
  GraduationCapIcon,
  HistoryIcon,
  LandmarkIcon,
  LayoutGridIcon,
  ListTreeIcon,
  NetworkIcon,
  PackageIcon,
  PercentIcon,
  SettingsIcon,
  Settings2Icon,
  ShoppingBagIcon,
  ShoppingCartIcon,
  Wand2Icon,
  TagsIcon,
  TrendingUpIcon,
  UsersIcon,
  WalletIcon,
  UploadIcon,
} from "lucide-react";

export type Item = { href: string; label: string; icon: typeof LayoutGridIcon; exact?: boolean };
export type Subgrupo = { label: string; items: Item[] };
/** Un grupo lleva sus opciones directas o, como Administración en SAP B1, subgrupos por área. */
export type Grupo = { label: string; icon: typeof LayoutGridIcon; items?: Item[]; subgrupos?: Subgrupo[] };

export const RESUMEN: Item = { href: "", label: "Resumen", icon: LayoutGridIcon, exact: true };

/** Árbol de exploración: lo comparten el menú lateral y el buscador global. */
export const GRUPOS: Grupo[] = [
  {
    label: "Administración",
    icon: SettingsIcon,
    subgrupos: [
      {
        label: "Empresa y sistema",
        items: [
          { href: "/configuracion/empresa", label: "Detalles de la empresa", icon: Building2Icon },
          { href: "/configuracion/visualizacion", label: "Visualización", icon: Settings2Icon },
          { href: "/configuracion/carga-inicial", label: "Carga inicial", icon: UploadIcon },
          { href: "/configuracion/periodos", label: "Períodos contables", icon: CalendarDaysIcon },
          { href: "/configuracion/usuarios", label: "Usuarios", icon: UsersIcon },
          { href: "/configuracion/auditoria", label: "Auditoría", icon: HistoryIcon },
        ],
      },
      {
        label: "Contabilidad",
        items: [
          { href: "/configuracion/plan-cuentas", label: "Plan de cuentas", icon: ListTreeIcon },
          { href: "/configuracion/determinacion-cuentas", label: "Reglas de imputación", icon: Wand2Icon },
          { href: "/configuracion/categorias", label: "Categorías contables", icon: TagsIcon },
          { href: "/configuracion/centros-costo", label: "Centros de costo", icon: NetworkIcon },
          { href: "/configuracion/impuestos", label: "Impuestos", icon: PercentIcon },
          { href: "/configuracion/cierre-ejercicio", label: "Cierre de ejercicio", icon: CalendarDaysIcon },
        ],
      },
      {
        label: "Monedas",
        items: [
          { href: "/configuracion/monedas", label: "Monedas", icon: CoinsIcon },
          { href: "/configuracion/tipos-cambio", label: "Tipos de cambio", icon: TrendingUpIcon },
        ],
      },
      {
        label: "Bancos y pagos",
        items: [
          { href: "/configuracion/cuentas-bancarias", label: "Cuentas bancarias", icon: CoinsIcon },
          { href: "/configuracion/metodos-pago", label: "Métodos de pago", icon: CoinsIcon },
          { href: "/configuracion/cartolas-formatos", label: "Formatos de cartola", icon: ListTreeIcon },
        ],
      },
      {
        label: "Integraciones",
        items: [{ href: "/configuracion/sii", label: "Conexión SII", icon: NetworkIcon }],
      },
    ],
  },
  {
    label: "Finanzas",
    icon: BookOpenIcon,
    items: [
      { href: "/contabilidad/asientos", label: "Asientos", icon: BookOpenIcon },
      { href: "/contabilidad/asientos/nuevo", label: "Nuevo asiento", icon: FilePlus2Icon },
    ],
  },
  {
    label: "Socios de Negocio",
    icon: UsersIcon,
    items: [
      { href: "/maestros/terceros", label: "Socios de negocio", icon: UsersIcon },
      { href: "/maestros/grupos-terceros", label: "Grupos de socios", icon: TagsIcon },
    ],
  },
  {
    label: "Inventario",
    icon: PackageIcon,
    items: [
      { href: "/inventario/productos", label: "Productos", icon: PackageIcon },
      { href: "/inventario/grupos-productos", label: "Grupos de artículos", icon: TagsIcon },
      { href: "/inventario/stock", label: "Existencias", icon: ListTreeIcon },
      { href: "/inventario/almacenes", label: "Almacenes", icon: LandmarkIcon },
      { href: "/inventario/traslados", label: "Traslados", icon: ListTreeIcon },
      { href: "/inventario/entradas", label: "Entrada de mercancías", icon: ListTreeIcon },
      { href: "/inventario/salidas", label: "Salida de mercancías", icon: ListTreeIcon },
      { href: "/inventario/conceptos-ajuste", label: "Conceptos de ajuste", icon: TagsIcon },
      { href: "/inventario/revalorizaciones", label: "Revalorización", icon: ListTreeIcon },
    ],
  },
  {
    label: "Activo Fijo",
    icon: LandmarkIcon,
    items: [
      { href: "/activos-fijos/activos", label: "Activos", icon: LandmarkIcon },
      { href: "/activos-fijos/clases", label: "Clases de activo", icon: TagsIcon },
      { href: "/activos-fijos/depreciacion", label: "Ejecutar depreciación", icon: CalendarDaysIcon },
      { href: "/activos-fijos/vidas-utiles", label: "Vidas útiles SII", icon: ListTreeIcon },
      { href: "/activos-fijos/correccion-monetaria", label: "Corrección monetaria", icon: PercentIcon },
      { href: "/activos-fijos/cierre", label: "Cierre de ejercicio", icon: CalendarDaysIcon },
    ],
  },
  {
    label: "Tesorería",
    icon: WalletIcon,
    items: [
      { href: "/tesoreria/pagos-recibidos", label: "Pagos recibidos", icon: TrendingUpIcon },
      { href: "/tesoreria/pagos-efectuados", label: "Pagos efectuados", icon: CoinsIcon },
      { href: "/tesoreria/cheques", label: "Cheques", icon: ListTreeIcon },
      { href: "/tesoreria/depositos", label: "Depósitos", icon: FileTextIcon },
      { href: "/tesoreria/cartolas", label: "Cartolas", icon: LandmarkIcon },
      { href: "/tesoreria/conciliacion", label: "Conciliación bancaria", icon: NetworkIcon },
    ],
  },
  {
    label: "Ventas",
    icon: ShoppingCartIcon,
    items: [
      { href: "/ventas/bandeja-sii", label: "Bandeja SII (XML)", icon: TrendingUpIcon },
      { href: "/ventas/facturas", label: "Facturas", icon: FileTextIcon },
      { href: "/ventas/notas-credito", label: "Notas de crédito", icon: FileTextIcon },
      { href: "/ventas/notas-debito", label: "Notas de débito", icon: FileTextIcon },
    ],
  },
  {
    label: "Compras",
    icon: ShoppingBagIcon,
    items: [
      { href: "/compras/bandeja-sii", label: "Bandeja SII (XML)", icon: TrendingUpIcon },
      { href: "/compras/pedidos", label: "Órdenes de compra", icon: FileTextIcon },
      { href: "/compras/entradas", label: "Entradas de mercadería", icon: PackageIcon },
      { href: "/compras/importaciones", label: "Importaciones", icon: PackageIcon },
      { href: "/compras/din", label: "Declaraciones de ingreso", icon: FileTextIcon },
      { href: "/compras/anticipos", label: "Anticipos a proveedores", icon: FileTextIcon },
      { href: "/compras/facturas", label: "Facturas", icon: FileTextIcon },
      { href: "/compras/notas-credito", label: "Notas de crédito", icon: FileTextIcon },
      { href: "/compras/notas-debito", label: "Notas de débito", icon: FileTextIcon },
      { href: "/compras/gr-ir", label: "Conciliación GR-IR", icon: NetworkIcon },
    ],
  },
  {
    label: "Informes",
    icon: BarChart3Icon,
    items: [
      { href: "/informes/balance", label: "Balance de 8 columnas", icon: ListTreeIcon },
      { href: "/informes/estado-resultados", label: "Estado de resultados", icon: TrendingUpIcon },
      { href: "/informes/activos-fijos", label: "Cuadro de evolución", icon: LandmarkIcon },
      { href: "/informes/activos-fijos-conciliacion", label: "Conciliación Tributario/IFRS", icon: TrendingUpIcon },
    ],
  },
  {
    label: "Capacitación",
    icon: GraduationCapIcon,
    items: [
      { href: "/capacitacion", label: "Guías de módulos", icon: GraduationCapIcon },
    ],
  },
];

