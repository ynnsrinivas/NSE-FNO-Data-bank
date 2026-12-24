"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const {
  dateRange,
  downloadAll,
  fileNameForDate,
  formatForDate,
  missingDates,
  outputPathForDate,
  urlsForDate,
  validateArchive,
  validateCsv,
} = require("../index");

function storedZip(filename, contents) {
  const name = Buffer.from(filename);
  const data = Buffer.from(contents);
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(0, 6);
  header.writeUInt16LE(0, 8);
  header.writeUInt32LE(data.length, 18);
  header.writeUInt32LE(data.length, 22);
  header.writeUInt16LE(name.length, 26);
  return Buffer.concat([header, name, data]);
}

test("uses legacy derivatives archive through 5 July 2024", () => {
  assert.equal(formatForDate("2024-07-05"), "legacy");
  assert.equal(fileNameForDate("2024-07-05"), "fo05JUL2024bhav.csv.zip");
  assert.match(urlsForDate("2024-07-05")[0], /historical\/DERIVATIVES\/2024\/JUL/);
});

test("uses UDiFF format from 8 July 2024", () => {
  assert.equal(formatForDate("2024-07-08"), "udiff");
  assert.equal(fileNameForDate("2024-07-08"), "BhavCopy_NSE_FO_0_0_0_20240708_F_0000.csv.zip");
  assert.match(urlsForDate("2024-07-08")[0], /content\/fo/);
});

test("organizes archives by year and month", () => {
  assert.equal(
    outputPathForDate("/repo", "2026-08-31"),
    path.join("/repo", "data", "2026", "08", "BhavCopy_NSE_FO_0_0_0_20260831_F_0000.csv.zip"),
  );
});

test("validates a UDiFF FO row and requested trade date", () => {
  const csv = [
    "TradDt,BizDt,Sgmt,TckrSymb,XpryDt,StrkPric,OptnTp,OpnPric,ClsPric,TtlTradgVol,OpnIntrst",
    "2026-08-31,2026-08-31,FO,NIFTY,2026-09-24,25000,CE,100,110,42,900",
  ].join("\n");
  assert.deepEqual(validateCsv(csv, "2026-08-31", "udiff"), { rows: 1, columns: 11 });
  assert.throws(() => validateCsv(csv, "2026-08-28", "udiff"), /trade date/);
  const archive = storedZip("BhavCopy_NSE_FO_0_0_0_20260831_F_0000.csv", csv);
  assert.deepEqual(validateArchive(archive, "2026-08-31"), {
    rows: 1,
    columns: 11,
    format: "udiff",
    entry: "BhavCopy_NSE_FO_0_0_0_20260831_F_0000.csv",
    zipBytes: archive.length,
  });
});

test("validates a legacy FO row and requested timestamp", () => {
  const csv = [
    "INSTRUMENT,SYMBOL,EXPIRY_DT,STRIKE_PR,OPTION_TYP,OPEN,HIGH,LOW,CLOSE,SETTLE_PR,CONTRACTS,VAL_INLAKH,OPEN_INT,CHG_IN_OI,TIMESTAMP",
    "FUTIDX,NIFTY,25-JUL-2024,0,XX,24000,24100,23900,24050,24050,10,100,200,5,05-JUL-2024",
  ].join("\n");
  assert.deepEqual(validateCsv(csv, "2024-07-05", "legacy"), { rows: 1, columns: 15 });
});

test("builds inclusive date ranges", () => {
  assert.deepEqual(dateRange("2024-07-05", "2024-07-08"), [
    "2024-07-05", "2024-07-06", "2024-07-07", "2024-07-08",
  ]);
});

test("catch-up lists every date without a file, weekends included", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "fno-"));
  for (const iso of ["2026-11-06", "2026-11-09"]) {
    const file = outputPathForDate(root, iso);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, "x");
  }
  assert.deepEqual(await missingDates(root, "2026-11-10", 5), [
    "2026-11-05", "2026-11-07", "2026-11-08", "2026-11-10",
  ]);
  await fs.rm(root, { recursive: true });
});

test("one failed date does not stop the others", async () => {
  const tried = [];
  const failed = await downloadAll(["2026-12-01", "2026-12-02", "2026-12-03"], 0, async (iso) => {
    tried.push(iso);
    if (iso === "2026-12-02") throw new Error("NSE unavailable");
  });
  assert.deepEqual(tried, ["2026-12-01", "2026-12-02", "2026-12-03"]);
  assert.deepEqual(failed, ["2026-12-02"]);
});

test("accepts old legacy files that write the day without a leading zero", () => {
  const csv = (stamp) => [
    "INSTRUMENT,SYMBOL,EXPIRY_DT,STRIKE_PR,OPTION_TYP,OPEN,HIGH,LOW,CLOSE,SETTLE_PR,CONTRACTS,VAL_INLAKH,OPEN_INT,CHG_IN_OI,TIMESTAMP",
    `FUTIDX,NIFTY,31-JAN-2008,0,XX,6100,6200,6000,6150,6150,10,100,200,5,${stamp}`,
  ].join("\n");
  assert.equal(validateCsv(csv("1-Jan-2008"), "2008-01-01", "legacy").rows, 1);
  assert.throws(() => validateCsv(csv("1-Jan-2008"), "2008-01-11", "legacy"), /timestamp 1-JAN-2008/);
  assert.throws(() => validateCsv(csv("11-Jan-2008"), "2008-01-01", "legacy"), /does not match/);
});
