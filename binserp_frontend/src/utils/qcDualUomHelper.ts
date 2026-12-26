/**
 * Shared Dual-UOM helper for Quality Control screens (Incoming QC, FG QC, Job Work QC).
 * Ensures QC displays and accepts quantities in the exact unit the GRN / Return was received in
 * (`selectedUnit`), while showing the paired unit (Primary <-> Secondary) and converting
 * cleanly back to primary + secondary quantities for backend ACID inventory sync.
 */

export interface QcUomInfo {
  primaryUnit: string;
  secondaryUnit: string;
  hasSecondaryUnit: boolean;
  conversionFactor: number;
  selectedUnit: string;
  isSecSelected: boolean;
  displayUnit: string;
  pairedUnit: string;
  toDisplayQty: (primaryQty: number) => number;
  toPairedQty: (primaryQty: number) => number;
  displayToPrimaryQty: (displayQty: number) => number;
}

const round4 = (n: number): number => {
  const num = Number(n) || 0;
  return parseFloat(num.toFixed(4));
};

export const fmtQcQty = (n?: number): string => {
  const num = Number(n) || 0;
  return Number.isInteger(num)
    ? num.toLocaleString("en-IN")
    : round4(num).toLocaleString("en-IN", { maximumFractionDigits: 4 });
};

export function getQcUomInfo(item: any): QcUomInfo {
  const primaryUnit = String(item?.unit || item?.material?.unit || item?.fgItem?.unit || "PCS").trim() || "PCS";
  const rawSecUnit = String(item?.secondaryUnit || item?.material?.secondaryUnit || item?.fgItem?.secondaryUnit || "").trim();
  const rawHasSec = Boolean(item?.hasSecondaryUnit || item?.material?.hasSecondaryUnit || item?.fgItem?.hasSecondaryUnit);
  const hasSecondaryUnit = rawHasSec && Boolean(rawSecUnit) && rawSecUnit.toLowerCase() !== primaryUnit.toLowerCase();
  const rawConv = Number(item?.conversionFactor || item?.material?.conversionFactor || item?.fgItem?.conversionFactor);
  const conversionFactor = !isNaN(rawConv) && rawConv > 0 ? rawConv : 1;

  const selectedUnit = String(item?.selectedUnit || primaryUnit).trim() || primaryUnit;
  const isSecSelected = Boolean(
    hasSecondaryUnit &&
    selectedUnit.toLowerCase() === rawSecUnit.toLowerCase()
  );

  const displayUnit = isSecSelected ? rawSecUnit : primaryUnit;
  const pairedUnit = hasSecondaryUnit ? (isSecSelected ? primaryUnit : rawSecUnit) : "";

  return {
    primaryUnit,
    secondaryUnit: hasSecondaryUnit ? rawSecUnit : "",
    hasSecondaryUnit,
    conversionFactor,
    selectedUnit,
    isSecSelected,
    displayUnit,
    pairedUnit,
    toDisplayQty: (primaryQty: number) => {
      const p = Number(primaryQty) || 0;
      return isSecSelected ? round4(p * conversionFactor) : round4(p);
    },
    toPairedQty: (primaryQty: number) => {
      if (!hasSecondaryUnit) return 0;
      const p = Number(primaryQty) || 0;
      return isSecSelected ? round4(p) : round4(p * conversionFactor);
    },
    displayToPrimaryQty: (displayQty: number) => {
      const d = Number(displayQty) || 0;
      return isSecSelected && conversionFactor > 0 ? round4(d / conversionFactor) : round4(d);
    },
  };
}
