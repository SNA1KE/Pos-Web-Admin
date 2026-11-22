/**
 * CSV parsing and generation utilities for imports/exports
 */

export function parseCSV(text: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;
  let i = 0;
  
  while (i < text.length) {
    const char = text[i];
    const nextChar = text[i + 1];
    
    if (char === '"') {
      if (inQuotes && nextChar === '"') {
        // Escaped quote
        currentField += '"';
        i += 2;
        continue;
      } else {
        inQuotes = !inQuotes;
        i++;
        continue;
      }
    }
    
    if (char === ',' && !inQuotes) {
      currentRow.push(currentField);
      currentField = "";
      i++;
      continue;
    }
    
    if ((char === '\n' || char === '\r') && !inQuotes) {
      if (char === '\r' && nextChar === '\n') {
        i += 2;
      } else {
        i++;
      }
      currentRow.push(currentField);
      if (currentRow.length > 0 || currentRow.some(f => f.trim() !== "")) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentField = "";
      continue;
    }
    
    currentField += char;
    i++;
  }
  
  if (currentField !== "" || currentRow.length > 0) {
    currentRow.push(currentField);
    if (currentRow.length > 0) {
      rows.push(currentRow);
    }
  }
  
  return rows;
}

export function generateCSV(rows: string[][]): string {
  const escapeCell = (cell: string): string => {
    if (cell === null || cell === undefined) return "";
    const str = String(cell);
    // Neutralize formula injection
    if (/^[=+\-@]/.test(str)) {
      return "'" + str.replace(/"/g, '""');
    }
    if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
      return '"' + str.replace(/"/g, '""') + '"';
    }
    return str;
  };
  
  return rows.map(row => row.map(escapeCell).join(',')).join('\r\n') + '\r\n';
}

export const PRODUCT_IMPORT_TEMPLATE = [
  ["name", "description", "sku", "barcode", "selling_price", "cost", "category", "active"],
  ["Example Product", "Product description", "SKU-001", "123456789012", "9.99", "5.00", "General", "true"]
];

export const OPENING_STOCK_TEMPLATE = [
  ["store_id", "sku", "quantity", "reason", "reference"],
  ["", "SKU-001", "100", "Opening stock", "OPENING-001"]
];