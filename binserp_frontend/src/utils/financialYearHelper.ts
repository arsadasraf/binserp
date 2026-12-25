/**
 * Central Indian Financial Year (FY: 1 April – 31 March) date filter utility.
 * Used uniformly across the entire Store module (Sales, Purchase, Inventory, WIP, Job Work).
 */

export interface FinancialYearOption {
  value: string; // e.g. "FY-2026-2027"
  label: string; // e.g. "FY 2026-27"
  startYear: number;
  endYear: number;
  startDate: Date;
  endDate: Date;
}

/**
 * Returns the canonical Indian Financial Year key for a reference date.
 * Apr–Dec => FY-{year}-{year+1}
 * Jan–Mar => FY-{year-1}-{year}
 */
export function getCurrentFinancialYear(refDate: Date = new Date()): string {
  const year = refDate.getFullYear();
  const month = refDate.getMonth(); // 0 = Jan, 3 = Apr
  const startYear = month >= 3 ? year : year - 1;
  return `FY-${startYear}-${startYear + 1}`;
}

/**
 * Generates Financial Year dropdown options (newest first).
 * Default: Next FY + Current FY + 5 previous FYs.
 */
export function getFinancialYearOptions(
  pastYears: number = 5,
  includeNext: boolean = true,
  refDate: Date = new Date()
): FinancialYearOption[] {
  const year = refDate.getFullYear();
  const month = refDate.getMonth();
  const currentFyStart = month >= 3 ? year : year - 1;
  const maxStart = includeNext ? currentFyStart + 1 : currentFyStart;
  const minStart = currentFyStart - pastYears;

  const options: FinancialYearOption[] = [];
  for (let y = maxStart; y >= minStart; y--) {
    const endYear = y + 1;
    const shortEnd = String(endYear).slice(-2);
    options.push({
      value: `FY-${y}-${endYear}`,
      label: `FY ${y}-${shortEnd}`,
      startYear: y,
      endYear,
      startDate: new Date(y, 3, 1, 0, 0, 0, 0),       // 1 April 00:00:00.000
      endDate: new Date(endYear, 2, 31, 23, 59, 59, 999), // 31 March 23:59:59.999
    });
  }
  return options;
}

/**
 * Parses an FY key ("FY-2025-2026", "FY 2025-26", "2025-26", "2025-2026", or "2025")
 * into exact local Date boundaries (1 Apr startYr 00:00:00 -> 31 Mar endYr 23:59:59.999).
 */
export function getFinancialYearBounds(fyValue: string | undefined | null): { start: Date; end: Date } | null {
  if (!fyValue) return null;
  const raw = String(fyValue).trim().toUpperCase();
  if (!raw) return null;

  // Match FY-2025-2026, FY 2025-26, 2025-2026, 2025-26
  const match = raw.match(/(\d{4})\s*[-/]\s*(\d{2,4})/);
  if (match) {
    const startYr = parseInt(match[1], 10);
    let endYr = parseInt(match[2], 10);
    if (endYr < 100) {
      endYr = Math.floor(startYr / 100) * 100 + endYr;
    }
    if (!isNaN(startYr) && !isNaN(endYr)) {
      return {
        start: new Date(startYr, 3, 1, 0, 0, 0, 0),
        end: new Date(endYr, 2, 31, 23, 59, 59, 999),
      };
    }
  }

  // Fallback: single 4-digit start year treated as Indian FY starting April of that year
  const singleMatch = raw.match(/^(\d{4})$/);
  if (singleMatch) {
    const startYr = parseInt(singleMatch[1], 10);
    return {
      start: new Date(startYr, 3, 1, 0, 0, 0, 0),
      end: new Date(startYr + 1, 2, 31, 23, 59, 59, 999),
    };
  }

  return null;
}

/**
 * Returns local YYYY-MM-DD start and end date strings for a Financial Year key.
 */
export function getFinancialYearYmdRange(fyValue: string): { start: string; end: string } | null {
  const bounds = getFinancialYearBounds(fyValue);
  if (!bounds) return null;
  const fmt = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { start: fmt(bounds.start), end: fmt(bounds.end) };
}

/**
 * Checks whether a date (Date object, ISO string, or YYYY-MM-DD string) falls within the given Financial Year.
 */
export function isDateInFinancialYear(
  dateInput: Date | string | number | undefined | null,
  fyValue: string | undefined | null
): boolean {
  if (!fyValue) return true;
  if (!dateInput) return false;
  const bounds = getFinancialYearBounds(fyValue);
  if (!bounds) return true;

  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(d.getTime())) return false;
  return d >= bounds.start && d <= bounds.end;
}

/**
 * Formats an FY key (e.g. "FY-2026-2027") into a clean display label ("FY 2026-27").
 */
export function formatFinancialYearLabel(fyValue: string | undefined | null): string {
  if (!fyValue) return '';
  const bounds = getFinancialYearBounds(fyValue);
  if (!bounds) return String(fyValue);
  const startYr = bounds.start.getFullYear();
  const shortEnd = String(bounds.end.getFullYear()).slice(-2);
  return `FY ${startYr}-${shortEnd}`;
}
