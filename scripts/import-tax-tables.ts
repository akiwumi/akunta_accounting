/**
 * Imports Skatteverket's monthly tax tables (allmänna tabeller, månadslön)
 * for one or more years from Skatteverket's open data into TaxTableRow.
 *
 *   npx tsx scripts/import-tax-tables.ts 2026
 *   npx tsx scripts/import-tax-tables.ts 2025 2026
 *
 * Source: https://skatteverket.entryscape.net/rowstore/dataset/88320397-5c32-4c16-ae79-d36d95b17b95
 * The app also imports a year by itself the first time a salary for that
 * year is worked out (lib/payroll/tax-tables.ts, ensureTaxTables).
 */

import "dotenv/config";

import { prisma } from "@/lib/db";
import { importTaxTables } from "@/lib/payroll/tax-tables";

const main = async () => {
  const years = process.argv.slice(2).map(Number).filter((year) => Number.isInteger(year) && year >= 2020 && year <= 2099);
  if (years.length === 0) years.push(new Date().getUTCFullYear());
  for (const year of years) {
    const count = await importTaxTables(year);
    console.log(`Imported ${count} tax table rows for ${year}.`);
  }
};

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
