/** Workspace sections, shared by the sidebar and the home page. */
export const SECTIONS = [
  { href: "sales", title: "Sales", text: "Receipts, returns, refunds and voids.", managers: false },
  { href: "reports", title: "Reports", text: "Sales by day, store, employee and product.", managers: true },
  { href: "catalog", title: "Products", text: "Products, variants, barcodes and prices.", managers: false },
  { href: "inventory", title: "Stock", text: "Stock by store, adjustments and history.", managers: false },
  { href: "transfers", title: "Stock transfers", text: "Move stock between stores.", managers: true },
  { href: "imports", title: "Imports and exports", text: "Load products and stock from a spreadsheet.", managers: true },
  { href: "customers", title: "Customers", text: "Names and contact details.", managers: false },
  { href: "employees", title: "Employees", text: "Cashiers, managers, stores and PINs.", managers: true },
  { href: "shifts", title: "Shifts", text: "Cash drawers, counts and differences.", managers: true },
  { href: "devices", title: "Tills", text: "Add or remove the devices you sell on.", managers: false },
  { href: "stores", title: "Stores", text: "Add and rename stores.", managers: true },
  { href: "sales/settings", title: "Currency and tax", text: "Checkout settings for each store.", managers: false },
] as const;
