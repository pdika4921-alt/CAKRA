import type Database from "better-sqlite3";

export interface BpjsConfigRow {
  id: number;
  company_id: number;
  program_code: string;
  program_name: string;
  employee_rate: number;
  company_rate: number;
  wage_cap: number | null;
}

export interface TaxTerRow {
  id: number;
  ter_category: "A" | "B" | "C";
  min_gross: number;
  max_gross: number | null;
  rate_percent: number;
  pmk_reference: string;
}

export function ptkpToTerCategory(ptkp: string): "A" | "B" | "C" {
  const clean = (ptkp || "TK/0").toUpperCase().trim();
  if (["TK/0", "TK/1", "K/0"].includes(clean)) return "A";
  if (["TK/2", "TK/3", "K/1", "K/2"].includes(clean)) return "B";
  return "C"; // K/3
}

export function calculateEmployeePayroll(
  db: Database.Database,
  params: {
    companyId: number;
    baseSalary: number;
    fixedAllowance: number;
    mealTransportAllowance: number;
    overtimeHours: number;
    lateDays: number;
    absentDays: number;
    ptkpStatus: string;
    activeKasbonInstallment: number;
  },
) {
  const bpjsConfigs = db
    .prepare(
      `SELECT id, company_id, program_code, program_name, employee_rate, company_rate, wage_cap
       FROM bpjs_configs WHERE company_id = ?`,
    )
    .all(params.companyId) as BpjsConfigRow[];

  const hourlyBase = (params.baseSalary + params.fixedAllowance) / 173;
  // Kepmenaker overtime formula simplified for shift guards: avg 1.75x hourly rate
  const overtimePay = Math.round(params.overtimeHours * hourlyBase * 1.75);
  const lateDeduction = Math.round(params.lateDays * 35000 + params.absentDays * (params.baseSalary / 25));

  const fixedBaseForBpjs = params.baseSalary + params.fixedAllowance;

  let bpjsEmployee = 0;
  let bpjsCompany = 0;
  const bpjsBreakdown: Record<string, { employee: number; company: number }> = {};

  for (const cfg of bpjsConfigs) {
    const cappedWage =
      cfg.wage_cap && cfg.wage_cap > 0
        ? Math.min(fixedBaseForBpjs, cfg.wage_cap)
        : fixedBaseForBpjs;
    const empAmt = Math.round(cappedWage * cfg.employee_rate);
    const compAmt = Math.round(cappedWage * cfg.company_rate);
    bpjsEmployee += empAmt;
    bpjsCompany += compAmt;
    bpjsBreakdown[cfg.program_code] = { employee: empAmt, company: compAmt };
  }

  // Gross income for PPh 21 TER includes company-paid JKK, JKM, JKN (per UU HPP & PMK 168/2023)
  const jkkComp = bpjsBreakdown["JKK"]?.company ?? 0;
  const jkmComp = bpjsBreakdown["JKM"]?.company ?? 0;
  const jknComp = bpjsBreakdown["JKN"]?.company ?? 0;

  const grossForTax = Math.max(
    0,
    params.baseSalary +
      params.fixedAllowance +
      params.mealTransportAllowance +
      overtimePay +
      jkkComp +
      jkmComp +
      jknComp -
      lateDeduction,
  );

  const terCategory = ptkpToTerCategory(params.ptkpStatus);
  const terRow = db
    .prepare(
      `SELECT * FROM tax_ter_configs
       WHERE ter_category = ?
         AND min_gross <= ?
         AND (max_gross IS NULL OR max_gross >= ?)
       ORDER BY min_gross DESC LIMIT 1`,
    )
    .get(terCategory, grossForTax, grossForTax) as TaxTerRow | undefined;

  const terRatePercent = terRow ? terRow.rate_percent : 0;
  const pph21Ter = Math.round(grossForTax * (terRatePercent / 100));

  const allowances = params.fixedAllowance + params.mealTransportAllowance;
  const grossCash = params.baseSalary + allowances + overtimePay;
  const netSalary = Math.max(
    0,
    grossCash - lateDeduction - bpjsEmployee - pph21Ter - params.activeKasbonInstallment,
  );

  return {
    baseSalary: params.baseSalary,
    allowances,
    overtimePay,
    lateDeduction,
    bpjsEmployee,
    bpjsCompany,
    bpjsBreakdown,
    terCategory,
    terRatePercent,
    pph21Ter,
    kasbonDeduction: params.activeKasbonInstallment,
    netSalary,
  };
}
