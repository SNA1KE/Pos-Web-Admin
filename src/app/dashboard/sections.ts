/** Workspace sections, shared by the sidebar and the home page. */
export const SECTIONS = [
  { href: "sales", title: "Sales", text: "Receipts, returns, refunds and voids.", managers: false, owner: false },
  { href: "reports", title: "Reports", text: "Sales by day, store, employee and product.", managers: true, owner: false },
  { href: "catalog", title: "Products", text: "Products, variants, barcodes and prices.", managers: false, owner: false },
  { href: "inventory", title: "Stock", text: "Stock by store, adjustments and history.", managers: false, owner: false },
  { href: "transfers", title: "Stock transfers", text: "Move stock between stores.", managers: true, owner: false },
  { href: "imports", title: "Imports and exports", text: "Load products and stock from a spreadsheet.", managers: true, owner: false },
  { href: "customers", title: "Customers", text: "Names and contact details.", managers: false, owner: false },
  { href: "employees", title: "Employees", text: "Cashiers, managers, stores and PINs.", managers: true, owner: false },
  { href: "shifts", title: "Shifts", text: "Cash drawers, counts and differences.", managers: true, owner: false },
  { href: "devices", title: "Tills", text: "Add or remove the devices you sell on.", managers: false, owner: false },
  { href: "stores", title: "Stores", text: "Add and rename stores.", managers: true, owner: false },
  { href: "sales/settings", title: "Currency and tax", text: "Checkout settings for each store.", managers: false, owner: false },
  { href: "colors", title: "Colours", text: "Choose the colours of your dashboard.", managers: true, owner: true },
] as const;
