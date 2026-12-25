# BinsERP — Store & Quality Module Complete SOP & Work Instruction Manual

**Purpose:** This manual explains **every tab, sub-tab, and workflow** in the **Store** and **Quality** modules in simple, step-by-step language so any operator, storekeeper, buyer, sales coordinator, production supervisor, or QC inspector can understand the full factory lifecycle and operate BinsERP accurately.

---

## 1. The Complete Factory Lifecycle (Big Picture)

Think of BinsERP Store & Quality as **one connected chain** from Customer Inquiry to Final Dispatch & Billing:

```mermaid
flowchart TD
    A["1. MASTERS<br/>Setup Items, BOM, Customers, Vendors, Prefixes"] --> B["2. SALES<br/>Inward RFQ → Outward Quotation → Customer PO → Order Acknowledgement (OA)"]
    B --> C["3. MRP DEMAND PLAN<br/>Explode FG BOM → Check Stock → Find Material Shortages"]
    C --> D["4. PURCHASE<br/>RFQ → Vendor Quote → Purchase PO / Job Work PO"]
    D --> E["5. INWARD GRN (Store > Inventory)<br/>Receive RM / BO / Consumables"]
    E -->|"QC Required = ON"| F["6. QUALITY: INCOMING QC<br/>Inspect Lot → Accepted vs. Rejected"]
    E -->|"QC Required = OFF"| G["7. MAIN STORE INVENTORY<br/>Usable Stock Increases"]
    F -->|"Accepted Qty"| G
    F -->|"Rejected Qty"| M["MRB / REJECTION & REWORK HUB<br/>Return to Vendor / Debit Note / Rework / Scrap / Clear to Stock"]
    G --> H["8. WIP (SHOPFLOOR)<br/>Material Request → Material Issue → WIP Stock"]
    H --> I["9. JOB WORK (OUTSOURCING)<br/>Job Work PO ↔ Returnable DC → Vendor Processing → Return Inward"]
    I -->|"QC Required = ON"| J["QUALITY: JOB WORK QC"]
    J -->|"Accepted"| H
    J -->|"Rejected / Rework"| M
    H --> K["10. FG GRN (Finished Goods Receipt)<br/>Receive Completed Finished Goods"]
    K -->|"QC Required = ON"| L["QUALITY: FG QC / PDI"]
    L -->|"Accepted"| N["FG STORE STOCK READY"]
    L -->|"Rejected / Rework"| M
    K -->|"QC Required = OFF"| N
    N --> O["11. SALES DISPATCH & BILLING<br/>Sales Delivery Challan (DC) → Tax Invoice → Customer PO Auto-Completes"]
```

---

## 2. Module-by-Module Work Instructions

---

### MODULE A: Store > Masters (One-Time & Ongoing Setup)
**Goal:** Maintain clean master data so every transaction across Sales, Purchase, MRP, Inventory, and QC pulls accurate names, descriptions, units, GST, and BOMs.

| Sub-Tab | What It Does | Step-by-Step How to Use |
|---|---|---|
| **Company Info** | Stores your company name, GSTIN, address, bank details, and print terms. | Fill once. Automatically prints on all POs, DCs, Invoices, Quotations, and Salary/QC reports. |
| **Prefix Settings** | Sets document numbering (e.g. `PO/26-27/001`, `GRN-RM/...`), currency exchange rates (USD/EUR/GBP/AED), and 24-hour edit time-lock rules. | Update exchange rates or prefixes here whenever a new Financial Year starts. |
| **Categories & Locations** | Organizes items by category (e.g. Steel, Fasteners) and physical rack/bin location. | Create locations first so Storekeepers can assign stock bins during GRN. |
| **Customers & Vendors** | Master directory of buyers and suppliers with GSTIN, address, contact, and payment terms. | Always enter valid 15-digit **GSTIN** — BinsERP automatically detects **CGST+SGST (Intra-State)** vs. **IGST (Inter-State)** from the first 2 digits! |
| **Raw Materials / Bought-Outs / Consumables** | Item masters for purchased items. | Enter **Item Name**, **Technical Description**, **HSN**, **Primary Unit** (e.g. `KG`). If the item is bought/issued in two units (e.g. `1 KG = 10 PCS`), enable **Dual-UOM** and set the conversion ratio. |
| **Finished Goods (FG Items)** | Master list of products you manufacture and sell, including their **BOM (Bill of Materials)**. | Create the FG item → open **BOM** → add required RM/BO/Consumables manually or use **Import BOM via Excel Template** (auto-creates missing master items if not found). |

> **Important Rule:** Across the entire ERP, items are always identified by **Item Name + Technical Description** (not raw codes). Keep technical descriptions clear and accurate in Masters!

---

### MODULE B: Store > Sales (Inquiry to Cash)
**Goal:** Manage customer inquiries, quotations, customer POs, committed delivery dates, dispatches (DC), and GST billing.

| Sub-Tab | Purpose | Work Instruction (Step-by-Step) | Links To |
|---|---|---|---|
| **Sales Price List** | Standard customer-wise / FG selling prices. | Maintain agreed FG prices & currencies so Quotations and POs auto-fill rates. | Outward Quotation, Customer PO, Inventory Valuation |
| **Inward RFQ** | Log incoming customer enquiries. | Click **Log Inward RFQ** → select Customer, add FG items & expected dates → save. | Convert directly into **Outward Quotation** |
| **Outward Quotation** | Send formal price quotes to customers. | Click **Create Outward Quote** (or convert from RFQ) → verify rates/GST/validity → print PDF → mark `Sent`. | Link when logging **Customer PO** |
| **Customer PO** | Central order book of all confirmed customer orders. | 1. Click **Log Customer PO** → select Customer (or link Quotation), upload PO PDF, add items & rates.<br>2. Click **OA / Accept** to generate **Order Acknowledgement (OA)** and set **Committed Delivery Dates** (PO-level & line-item-wise).<br>3. Click **View → OTD Tab** anytime to track On-Time Delivery (PO Date vs. OA Committed Date vs. Actual Invoice Date) and export OTD Excel.<br>4. By default, the list shows **Active** POs (excluding `Completed` & `Cancelled`). Use **PO Date** / **Committed Date** filters (Financial Year + Month or Date Range) and Excel column filters. | Links to **MRP Demand Plan**, **Sales DC**, and **Sales Invoice** |
| **Delivery Challan (DC)** | Physical dispatch of goods leaving your factory. | 1. Click **Create DC** → select **Customer or Vendor** (both are searchable with `Customer`/`Vendor` badges).<br>2. Link one or more **Customer POs** → preview & fetch undispatched items.<br>3. Choose DC Type (`Sales`, `Job Work`, or `Service`) and verify **Reduce Stock** toggle.<br>4. Save & print DC PDF. | Deducts usable Store Stock (for Sales DC) and updates Customer PO `dispatchedQuantity` |
| **Billing (Sales Invoice)** | Final GST Tax Invoice to Customer (or Vendor). | 1. Click **Create Invoice** → select **Customer or Vendor** (`Customer`/`Vendor` badge).<br>2. Link existing **DC** (so stock is NOT deducted twice!) OR link **Customer PO(s)** directly.<br>3. Verify GST (CGST+SGST / IGST auto-selected from GSTIN), round-off, and save.<br>4. Print Tax Invoice PDF. | Auto-updates Customer PO status (`Partially Dispatched` → `Completed`) and deducts stock if direct invoice (not linked to a DC) |

---

### MODULE C: Store > MRP (Material Requirement Planning)
**Goal:** Turn Customer POs into an exact purchasing & production plan so you never over-buy or run out of materials.

#### Step-by-Step Work Instruction:
1. Go to **Store > MRP** (or **Store > Purchase > MRP**).
2. Click **Create MRP Demand Plan** → select one or more active **Customer POs** (or FG items manually).
3. BinsERP **explodes each FG's BOM**, checks your live **Main Store Stock** and **WIP Stock**, and calculates **Net Shortage Quantity** for every RM, BO, and Consumable.
4. Set a **Target Budget** if required and save the MRP Plan.
5. From inside the MRP Plan details:
   - Track **Revenue**, **BOM/RM Cost**, **PO Raised (count & ₹)**, and **Purchase Bills (count & ₹)** in real time.
   - Click **Raise PO** directly for shortage items — the new Purchase PO automatically links back to the MRP Plan (`mrpNumber`).
   - As **FG GRNs** are completed against this MRP Plan, MRP progress automatically updates (`Pending` → `In Progress` → `Completed`).

---

### MODULE D: Store > Purchase (Procure to Pay)
**Goal:** Source raw materials, bought-out parts, consumables, and job-work services from vendors and track bills accurately.

| Sub-Tab | Purpose | Work Instruction | Links To |
|---|---|---|---|
| **Vendor Price List** | Approved vendor-wise rates for RM/BO/Consumables. | Maintain standard rates (including Dual-UOM primary/secondary rates) so POs auto-fill prices. | Outward PO |
| **Outward RFQ & Vendor Quotation** | Request & compare vendor quotes before ordering. | Send Outward RFQ to vendors → record their quotes in **Vendor Quotation** → select best quote to raise PO. | Outward PO |
| **Outward PO (Material PO & Job Work PO)** | Official Purchase Orders sent to vendors. | 1. Click **Create PO** → select Vendor, optionally link an **MRP Plan** (or **Job Work Challan** for Job Work PO).<br>2. Add items, quantities, Dual-UOM unit, rates, GST, and terms → Save & print PO PDF.<br>3. You can also link/unlink an **MRP Plan** directly from the **MRP Link** column in the table. | Links to **MRP Plan**, **GRN**, **Job Work Challan**, and **Purchase Bill** |
| **Vendor PO Bucket** | Vendor-wise consolidated view of all open POs & pending deliveries. | Use for daily vendor follow-up to see what each vendor still owes you. | Outward PO & GRN |
| **Purchase Bills** | Record vendor tax invoices for accounting & payment tracking. | **Important Rule:** Creating a GRN does **NOT** automatically clutter Purchase Bills.<br>1. Go to **Store > Inventory > GRN History** and click **Move to Bill** on verified GRNs (can be undone if needed), OR<br>2. Click **Create Purchase Bill** directly and link PO / GRN / MRP Plan.<br>3. Track Actual Amount (Excl. Tax), GST, and With-Tax KPIs. | Updates MRP Plan billed financials and PO billing status |

---

### MODULE E: Store > Inventory (Stock & Inward Receiving)
**Goal:** Maintain 100% accurate live stock across all categories with complete traceability.

| Sub-Tab | Purpose | Work Instruction |
|---|---|---|
| **All Stock / RM / BO / Consumables / Finished Goods** | Live stock register with valuation, Dual-UOM quantities, WIP stock, and monthly inward/outward flow. | **How to read Stock Numbers:**<br>• `100 KG` → Usable stock available to issue/dispatch.<br>• `(+20 QC)` *(amber bracket)* → Received via GRN, currently **waiting for QC inspection** (NOT usable yet).<br>• `(5 QC Rej)` *(red bracket)* → **Rejected in QC** and quarantined in MRB (NOT usable).<br>• `(200 PCS)` *(indigo below)* → Equivalent Secondary Unit quantity (for Dual-UOM items). |
| **GRN History (Material GRN)** | Receive RM, BO, and Consumables from vendors against POs. | 1. Click **Create GRN** → select Vendor & linked **Purchase PO**.<br>2. Enter received quantities, invoice/challan no., and upload scanned PDF/photos.<br>3. **QC Toggle:**<br>   • **QC = ON** → Stock goes to `(+qty QC)` Pending QC; appears in **Quality > Incoming QC**.<br>   • **QC = OFF** → Stock goes directly to usable **Main Store Stock**.<br>4. Once verified, click **Move to Bill** in the GRN History row to push it to **Purchase Bills** (can click **Undo** if moved by mistake). |
| **FG GRN History (Finished Goods GRN)** | Receive completed Finished Goods from production into FG Store. | 1. Click **Create FG GRN** → optionally link **MRP Plan** (toggle **Show Attached FG Items** to preview MRP items without auto-dumping everything).<br>2. **QC Toggle:** ON sends FG to **Quality > FG QC** (shows `(+qty QC)` in FG Inventory); OFF adds directly to FG Stock.<br>3. **Consume WIP Toggle:** Off by default (does not auto-deduct WIP RM unless explicitly enabled). |
| **Stock Transaction Ledger** | Complete audit log of every single stock IN and OUT movement. | Filter by Financial Year, Month, Date Range, Item, or Movement Type to trace any stock change back to its exact GRN, QC Report, Material Issue, Job Work Challan, DC, or Invoice. |
| **Rejection & Rework Hub** | Store-side view of quarantined/rejected GRN items awaiting MRB action. | Same live MRB workflow as **Quality > Rejection Hub** (detailed in Module G). |

---

### MODULE F: Store > WIP (Shopfloor & Job Work Outsourcing)
**Goal:** Track materials issued from Main Store to Shopfloor (WIP) and materials sent outside to subcontractors (Job Work) until finished parts return.

#### 1. Shopfloor Material Flow (`Store > WIP > Requests & Inventory`)
| Sub-Tab | Purpose | Work Instruction |
|---|---|---|
| **Material Requests** | Production/Shopfloor requests RM, BO, or Consumables from Store. | Production raises request (linked to MRP Plan if applicable) → Store approves/issues against it. *(Note: 24-hour edit lock applies only to manual edits of request specs — Store can always issue materials against older requests.)* |
| **Material Issues (History)** | Store physically hands over stock to Shopfloor. | Store issues requested quantity (supports Dual-UOM) → **Main Store Stock decreases** and **Shopfloor WIP Stock increases**. |
| **WIP Inventory (All / RM / BO / FG / MRP Buckets / Ledger)** | Live view of everything currently lying on your shopfloor or at job-work vendors. | Check **Shopfloor WIP** vs. **Job Work WIP** balances, filter by MRP Bucket, or inspect the WIP Ledger by Financial Year / Date Range. |

#### 2. Job Work Outsourcing Flow (`Store > WIP > Job Work`)
| Sub-Tab | Purpose | Work Instruction |
|---|---|---|
| **Job Work Challan (Returnable DC)** | Send material to a subcontractor for outside processing (Machining, Plating, Welding, Assembly, etc.) and record returns. | **Sending Out:**<br>1. Click **Create Returnable DC** → select Subcontractor, Purpose (auto-applies to all lines; editable per line), and Material(s) to send.<br>2. For each line, confirm **Expected Return Material** (tick "Same Material" or search any Master item — no WIP stock needed for expected return item).<br>3. Save & print Returnable DC PDF.<br><br>**Receiving Back (Return Inward):**<br>1. Click **Receive / Return** on the Challan.<br>2. Enter received qty, editable process rate, and select return document type (**DC** or **Invoice**).<br>3. **If Return comes with Invoice:** Link/auto-create **Job Work Bill** (supports linking multiple Challans/POs for the same vendor) and auto-update linked Job Work PO status.<br>4. **QC Check:** Off by default — enable only if inspection is required (sends to **Quality > Job Work QC**). |
| **Item-Wise Vendor Stock** *(inside Job Work Challan)* | Shows exact balance lying with each subcontractor item-by-item. | • Displays **Primary Unit on top** and **Secondary Unit below** for Dual-UOM items (plus `Sent in <unit>` tag if dispatched in secondary unit).<br>• Displays every **Expected Return Item** with its own exact Return UOM & Dual-UOM pending quantity.<br>• Grand Total row shows **unit-wise totals** (`KG`, `PCS` separately) and supports Excel export + all-column Excel filters. |
| **Job Work Outward PO** | Commercial work order for subcontracting charges. | Create linked to a Job Work Challan (bidirectional sync of PO #, Challan #, and process rate), add notes, preview, or manually update status. |
| **Job Work Bills** | Subcontractor service bills for machining/processing charges. | Auto-created on Return with Invoice OR created manually linking one or multiple Job Work Challans & POs. |
| **Rate Directory** | Standard vendor-wise process rates. | Saves approved machining/process rates so Challans and Job Work POs auto-fill rates. |

---

### MODULE G: Quality Module (Inspection, Certificates & MRB)
**Goal:** Ensure **only inspected & accepted goods** enter usable stock, while every rejected or rework item is strictly quarantined and resolved with full financial & inventory traceability.

#### Golden Rule of Quality in BinsERP
> **Rejected stock NEVER enters usable Main Stock automatically.**
> Only **Accepted Qty** moves into usable stock (`currentStock` / `FGItem.quantity`). Rejected & Rework items stay quarantined and flow into the **Rejection & Rework Hub (MRB)** until formally cleared, returned, reworked, or scrapped.

| Sub-Tab | Purpose | Work Instruction (Step-by-Step) | What Happens Automatically |
|---|---|---|---|
| **Quality Overview** | Live dashboard of pending inspections, pass rates, and open rejections. | Review daily backlog across Incoming, Process, Job Work, and FG QC. | — |
| **Quality Master** | Define inspection parameters, tolerances, and instruments per item. | Set up standard test parameters once so QC forms load them automatically. | Auto-populates test checklists in QC forms |
| **Incoming QC** *(for Material GRNs)* | Inspect RM, BO, and Consumables received via GRN (`qcRequired = ON`). | 1. Open pending GRN item from queue.<br>2. Enter test results, **Accepted Qty**, **Rejected Qty**, defect category, and reason.<br>3. Submit QC Report. *(Note: Submitted quantities are locked after save to protect stock accuracy; remarks/reasons can still be updated.)* | • **Accepted Qty** → added to usable **Main Store Stock**.<br>• **Pending QC `(+qty QC)`** → reduced by `Accepted + Rejected` (even on 100% rejection!).<br>• **Rejected Qty** → moved to `(qty QC Rej)` quarantine + **MRB Rejection Hub**.<br>• GRN status updates to `Partial` or `Completed`. |
| **Process QC** | In-process shopfloor inspection during manufacturing. | Record pass/fail/rework quantities per Job Card & Workstation. | Failed/Rework parts automatically appear in **MRB Rejection Hub**. |
| **Job Work QC** *(for Subcontractor Returns)* | Inspect goods returned from Job Work vendors when QC was enabled on return. | 1. Open pending Job Work return item.<br>2. Record **Accepted**, **Rejected**, and **Rework** quantities + defect reason.<br>3. Generates `JW-SCN/...` QC Certificate. | • **Accepted Qty** → released to FG / RM / BO / Consumable Store or Active WIP.<br>• **Rejected + Rework Qty** → logged to WIP Rejection Bin + **MRB Rejection Hub**. |
| **FG QC (PDI)** *(for Finished Goods GRNs)* | Final inspection / Pre-Delivery Inspection before FG enters dispatchable stock. | 1. Open pending FG GRN item.<br>2. Enter test parameters, **Accepted**, **Rejected**, and **Rework** quantities.<br>3. Generates `PDI/...` Quality Certificate. | • **Accepted Qty** → added to **FG Stock** & updates linked **MRP Plan**.<br>• **Pending QC `(+qty QC)`** → clears.<br>• **Rejected / Rework Qty** → logged (`FG_QC_REJECTED`) + **MRB Rejection Hub**; FG GRN marked `Rejected` if 100% rejected. |
| **Rejection & Rework Hub (MRB)** | Central Material Review Board to decide the fate of every rejected/rework item. | Pick any pending ticket and choose **one of 5 actions**:<br>1. **Return to Vendor (RTV)** → Reduces `QC Rej` stock, generates Vendor Return **DC** + **Debit Note**.<br>2. **Vendor Replacement** → Reduces `QC Rej` stock, generates **Replacement DC** for FOC replacement.<br>3. **Internal / External Rework** → Creates **Rework Job Card** (and outward challan if external).<br>4. **Scrap & Write-Off** → Reduces `QC Rej` stock, logs **Scrap Certificate**.<br>5. **Added to Main Stock / Accept on Deviation** → Reduces `QC Rej` stock and moves approved qty into usable **Main Store Stock** with audit trail (`STK-CREDIT` / `DEV-NOTE`). | Full Stock Ledger traceability + automatic Debit Notes / Gate Passes / Stock Credits. |

---

## 3. Quick Cross-Module Linkage Cheat Sheet

| When You Do This... | ...This Updates Automatically |
|---|---|
| Create **Sales Invoice** linked to **Customer PO** | Customer PO billed qty & status (`Partially Dispatched` → `Completed`), OTD Report actual bill date, and FG Stock (unless already deducted by DC). |
| Create **Sales DC** linked to **Customer PO** | Deducts usable Store Stock and updates Customer PO dispatched qty. |
| Create **Purchase PO** linked to **MRP Plan** | MRP Plan's **PO Raised** count & ₹ value update immediately. |
| Click **Move to Bill** on a **GRN** | Creates/links **Purchase Bill** and updates MRP Plan's **Purchase Bills** ₹ value. |
| Create **GRN** with **QC = ON** | Stock stays out of usable inventory and shows as `(+qty QC)` until QC passes it. |
| Submit **Incoming / FG / Job Work QC** | Releases **only Accepted Qty** to usable stock, clears `(+qty QC)`, and sends Rejected/Rework Qty to **MRB Rejection Hub**. |
| Execute **MRB Action** on Rejected Stock | Clears `(qty QC Rej)` quarantine, updates usable stock (if Deviation/Main Stock) or generates Return DC + Debit Note (if RTV) or Scrap Certificate. |
| Return **Job Work Challan** with **Invoice** | Updates linked **Job Work PO** status and creates/links **Job Work Bill**. |

---

## 4. Role-Wise Daily Operating Checklist

1. **Sales Coordinator**
   - Log Inward RFQs → Send Outward Quotations → Log confirmed Customer POs → Issue **OA with Committed Dates**.
   - Check **Customer PO** tab (Active view) daily by **Committed Date** (FY/Month) and review **OTD** in Preview.
   - Raise **Sales DC** for dispatches and **Sales Invoice** for billing (Customers or Vendors).
2. **Planning & Purchase Engineer**
   - Run **MRP Demand Plan** for new Customer POs (`Received` / `Accepted`).
   - Raise **Purchase POs** (linked to MRP) for material shortages and **Job Work POs** for subcontracted processes.
   - Track **Vendor PO Bucket** and **MRP Financials** (PO Raised vs. Purchase Bills).
3. **Storekeeper**
   - Receive vendor deliveries via **Material GRN** (keep **QC = ON** for items needing inspection).
   - Receive finished production via **FG GRN**.
   - Issue materials against **WIP Material Requests** and dispatch/receive **Job Work Returnable DCs**.
   - Move verified GRNs to **Purchase Bills** via **Move to Bill** in GRN History.
   - Monitor **Inventory** for low stock, `(+qty QC)` backlogs, and `(qty QC Rej)` quarantine items.
4. **QC Inspector**
   - Daily clear pending queues in **Incoming QC**, **Job Work QC**, and **FG QC (PDI)**.
   - Review **Rejection & Rework Hub (MRB)** with Purchase/Production leads to close RTV, Rework, Scrap, or Deviation tickets promptly.

---

## 5. Key System Rules Everyone Should Know

- **Financial Year Filters (1 April – 31 March):** All date/year filters across Store follow the Indian Financial Year (`FY 2026-27`, `Apr` → `Mar`).
- **Dual-UOM Consistency:** For items with Primary + Secondary units (e.g. `KG` & `PCS`), BinsERP tracks both units across Masters, BOM, PO, GRN, QC, Inventory, WIP, and Job Work. Always verify both units when entering quantities.
- **24-Hour Time-Lock Policy:** Editing or deleting older records (GRNs, Customer POs, Challans, MRB tickets) is governed by the company time-lock setting in **Store > Masters > Prefix Settings** (operational actions like Issuing Materials or Receiving Returns are never blocked).
- **Excel Filters & Exports:** Almost every table has Excel-style column filters (click the filter icon in any column header) and an **Export Excel** button that exports exactly your currently filtered view.
- **Search Shortcut:** All search bars support **space-free & multi-keyword search** (e.g. typing `ss304 10mm` matches `SS 304 Rod 10 mm`).
