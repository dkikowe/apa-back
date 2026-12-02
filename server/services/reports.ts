import ExcelJS from "exceljs";
import { Types } from "mongoose";
import {
  MANGYSTAU_LIST_TITLE,
  regionalReports,
  REPORT_TITLES,
  type ReportType,
} from "../../shared/report-names.js";
import { regionLabel } from "../../shared/locations.js";
import { Participant, Payment, PaymentCategory, Finance } from "../models.js";
import { filtersSchema, memberPipeline, type Filters } from "./members.js";
import { backfillRegistrationNumbers } from "./registration-numbers.js";
import {
  AGE_LABELS,
  ageAt,
  ageGroup,
  dateSchema,
  STATUS_LABELS,
  missingParticipantFields,
  validIdentityIssuer,
  validityPeriod,
} from "../../shared/domain.js";
import {
  addPaymentTables,
  finishTable,
  setPaymentDate,
  startTable,
  type ReportColumn,
  documentName,
  reportName,
  reportDocumentText,
  reportRegion,
  showParticipantCount,
  kkCollator,
  type ReportPayment,
  type ReportHeading,
  type ReportCategory,
} from "./report-workbook.js";

import {
  compactRowHeight,
  compactRowLines,
  prepareCompactLayout,
} from "./provincial-sheet-layout.js";
import {
  registrationFeeLabel,
  registrationFeeName,
  paymentCategoryDisplay,
} from "./registration-fee.js";
import {
  countParticipant,
  districtCounts,
  type RegionCounts,
} from "./participant-distribution.js";

function finishCompactReport(
  sheet: ExcelJS.Worksheet,
  options?: Parameters<typeof prepareCompactLayout>[1],
) {
  const first = Number(sheet.pageSetup.printTitlesRow?.split(":").at(-1));
  const countLines = prepareCompactLayout(sheet, options);
  for (let n = first + 1; n <= sheet.rowCount; n++) {
    const row = sheet.getRow(n);
    row.height = compactRowHeight(compactRowLines(row, countLines));
  }
  finishTable(sheet);
}

const purposes: Record<ReportType, string> = {
  "mangystau-oblast":
    "Әр төлемнің сомасы, чектегі күні мен Астана уақыты бір ұяшықта көрсетілген.",
  "mangystau-district":
    "Таңдалған қала немесе ауданның қатысушылары, жас санаттары және төлемдері.",
  "event-payments": "Таңдалған іс-шара бойынша тіркелген барлық төлемдер.",
  awards:
    "Марапат қағазына жазылатын аты-жөні. Тізім аймақ пен аты-жөні бойынша реттелген.",
  urshyk:
    "Чектегі күні бойынша 6 500 ₸ және 6 487 ₸ мүшелік жарна, 1 600 ₸ тіркеу ақысы есепке алынды.",
  international:
    "Қатысушылардың аты-жөні, туған күні және жеке куәлік деректері.",
  members:
    "Таңдалған қатысушылардың жеке мәліметтері мен жылдық жарнасының жағдайы.",
  payments: "Әр қатысушының жарналары төлем мақсаты бойынша жинақталған.",
  income:
    "Жыл ішінде түскен мүшелік жарналар, қосымша төлемдер және өзге кірістер.",
  expense: "Жыл ішінде тіркелген шығыстар, олардың санаты мен түсініктемесі.",
  financial: "Күнтізбелік жылдағы кіріс, шығыс және есептік қалдық.",
};

export async function financialSummary(year: number) {
  const from = `${year}-01-01`,
    to = `${year + 1}-01-01`;
  const [members, other, months, memberMonths] = await Promise.all([
    Payment.aggregate([
      { $match: { voidedAt: null, paymentDate: { $gte: from, $lt: to } } },
      {
        $group: {
          _id: { $ifNull: ["$paymentKind", "membership"] },
          total: { $sum: "$amount" },
        },
      },
    ]),
    Finance.aggregate([
      { $match: { voidedAt: null, date: { $gte: from, $lt: to } } },
      { $group: { _id: "$type", total: { $sum: "$amount" } } },
    ]),
    Finance.aggregate([
      { $match: { voidedAt: null, date: { $gte: from, $lt: to } } },
      {
        $group: {
          _id: { month: { $substrBytes: ["$date", 5, 2] }, type: "$type" },
          total: { $sum: "$amount" },
        },
      },
    ]),
    Payment.aggregate([
      { $match: { voidedAt: null, paymentDate: { $gte: from, $lt: to } } },
      {
        $group: {
          _id: {
            month: { $substrBytes: ["$paymentDate", 5, 2] },
            kind: { $ifNull: ["$paymentKind", "membership"] },
          },
          total: { $sum: "$amount" },
        },
      },
    ]),
  ]);
  const membership = members.find((x) => x._id === "membership")?.total || 0,
    additional = members.find((x) => x._id === "additional")?.total || 0,
    income = other.find((x) => x._id === "income")?.total || 0,
    expense = other.find((x) => x._id === "expense")?.total || 0;
  return {
    membership,
    additional,
    income,
    expense,
    totalIncome: membership + additional + income,
    balance: membership + additional + income - expense,
    months: Array.from({ length: 12 }, (_, i) => {
      const key = String(i + 1).padStart(2, "0");
      return {
        month: i + 1,
        membership:
          memberMonths.find(
            (x) => x._id.month === key && x._id.kind === "membership",
          )?.total || 0,
        additional:
          memberMonths.find(
            (x) => x._id.month === key && x._id.kind === "additional",
          )?.total || 0,
        income:
          months.find((x) => x._id.month === key && x._id.type === "income")
            ?.total || 0,
        expense:
          months.find((x) => x._id.month === key && x._id.type === "expense")
            ?.total || 0,
      };
    }),
  };
}
export async function statistics(f: Filters) {
  const [rows, finance] = await Promise.all([
    Participant.aggregate([
      ...memberPipeline(f),
      {
        $facet: {
          totals: [
            {
              $group: {
                _id: null,
                count: { $sum: 1 },
                paid: { $sum: { $cond: [{ $eq: ["$status", "paid"] }, 1, 0] } },
                partial: {
                  $sum: { $cond: [{ $eq: ["$status", "partial"] }, 1, 0] },
                },
                unpaid: {
                  $sum: { $cond: [{ $eq: ["$status", "unpaid"] }, 1, 0] },
                },
                totalPaid: { $sum: "$totalPaid" },
                remaining: { $sum: "$remaining" },
                overpayment: { $sum: "$overpayment" },
              },
            },
          ],
          regions: [{ $group: { _id: "$region", count: { $sum: 1 } } }],
          ages: [{ $group: { _id: "$ageGroup", count: { $sum: 1 } } }],
        },
      },
    ]),
    financialSummary(f.year),
  ]);
  return {
    ...rows[0],
    totals: rows[0].totals[0] || {
      count: 0,
      paid: 0,
      partial: 0,
      unpaid: 0,
      totalPaid: 0,
      remaining: 0,
      overpayment: 0,
    },
    finance,
  };
}
export const reportTypes = Object.keys(REPORT_TITLES) as [
  ReportType,
  ...ReportType[],
];
const reportPersonProjection = {
  registrationNumber: 1,
  lastName: 1,
  firstName: 1,
  middleName: 1,
  phone: 1,
  birthDate: 1,
  lastNameLatin: 1,
  firstNameLatin: 1,
  region: 1,
  village: 1,
  deletedAt: 1,
  siteHiddenAt: 1,
};
async function reportPayments(
  match: Record<string, unknown>,
  region = "",
  registrationIds = findRegistrationCategoryIds(),
): Promise<ReportPayment[]> {
  const [rows, ids] = await Promise.all([
    Payment.aggregate<ReportPayment>([
      { $match: { ...match, voidedAt: null } },
      { $sort: { paymentDate: -1, paymentTime: -1, createdAt: -1, _id: -1 } },
      {
        $lookup: {
          from: Participant.collection.name,
          localField: "participantId",
          foreignField: "_id",
          pipeline: [
            {
              $project: reportPersonProjection,
            },
          ],
          as: "person",
        },
      },
      { $set: { person: { $arrayElemAt: ["$person", 0] } } },
      ...(region
        ? [{ $match: { "person.region": region, "person.deletedAt": null } }]
        : []),
      {
        $project: {
          participantId: 1,
          // Keep the ledger entry and its region filter while omitting hidden profile details.
          person: {
            $cond: [
              { $ifNull: ["$person.siteHiddenAt", false] },
              { siteHiddenAt: "$person.siteHiddenAt" },
              "$person",
            ],
          },
          year: 1,
          amount: 1,
          paymentKind: 1,
          paymentCategoryName: 1,
          paymentCategoryId: 1,
          paymentDate: 1,
          paymentTime: 1,
          receiptNumber: 1,
          payerName: 1,
          recipientName: 1,
          receiptType: 1,
          method: 1,
        },
      },
    ]),
    registrationIds,
  ]);
  const registrationKeys = new Set(ids.map(String));
  for (const row of rows) {
    if (paymentCategoryDisplay(row, registrationKeys) === registrationFeeLabel)
      row.paymentCategoryName = registrationFeeLabel;
  }
  return rows;
}
type RosterType = "awards" | "urshyk" | "international";

const nativeName = {
  header: "Аты-жөні (құжат бойынша)",
  key: "name",
  width: 25,
};
const documentColumns: ReportColumn[] = [
  nativeName,
  { header: "Туған күні", key: "birthDate", width: 12 },
  { header: "Азаматтығы", key: "citizenship", width: 15 },
  { header: "Туған жері", key: "birthplace", width: 18 },
  { header: "Куәлік нөмірі", key: "documentNumber", width: 13 },
  { header: "Кім берді", key: "issuedBy", width: 20 },
  { header: "Жарамдылық мерзімі", key: "validity", width: 15 },
];
const republicanAmountColumns = [
  { header: "Мүшелік жарна, ₸", key: "membership", width: 13, money: true },
  { header: "Тіркеу ақысы, ₸", key: "registration", width: 13, money: true },
  { header: "Барлығы, ₸", key: "total", width: 12, money: true },
] as const;
const rosterColumns: Record<RosterType, ReportColumn[]> = {
  awards: [
    nativeName,
    { header: "Аймақ", key: "region", width: 25 },
    { header: "Елді мекен", key: "village", width: 18 },
  ],
  urshyk: [...documentColumns, ...republicanAmountColumns],
  international: documentColumns,
};

function findRegistrationCategoryIds() {
  return PaymentCategory.distinct("_id", {
    name: registrationFeeName,
  }).exec();
}

function registrationPaymentMatch(ids: unknown[]) {
  return {
    $or: [
      { paymentCategoryName: registrationFeeName },
      // Older payments may have retained only the category reference.
      {
        paymentCategoryName: { $in: [null, ""] },
        paymentCategoryId: { $in: ids },
      },
    ],
  };
}

// Match the purpose as well as the amount so 1,600 ₸ for rent stays separate.
async function republicanPayers(year: number, region: string) {
  const registrationIds = await findRegistrationCategoryIds();
  return Payment.aggregate([
    {
      $match: {
        voidedAt: null,
        paymentDate: { $gte: `${year}-01-01`, $lt: `${year + 1}-01-01` },
        $or: [
          {
            paymentKind: { $in: [null, "membership"] },
            amount: { $in: [650000, 648700] },
          },
          {
            paymentKind: "additional",
            ...registrationPaymentMatch(registrationIds),
            amount: 160000,
          },
        ],
      },
    },
    {
      $group: {
        _id: "$participantId",
        membership: {
          $sum: {
            $cond: [{ $eq: ["$paymentKind", "additional"] }, 0, "$amount"],
          },
        },
        registration: {
          $sum: {
            $cond: [{ $eq: ["$paymentKind", "additional"] }, "$amount", 0],
          },
        },
      },
    },
    {
      $lookup: {
        from: Participant.collection.name,
        localField: "_id",
        foreignField: "_id",
        pipeline: [
          {
            $match: {
              archivedAt: null,
              deletedAt: null,
              siteHiddenAt: null,
              ...(region ? { region } : {}),
            },
          },
          {
            $project: {
              lastName: 1,
              firstName: 1,
              middleName: 1,
              fullNameKk: 1,
              fullNameRu: 1,
              lastNameLatin: 1,
              firstNameLatin: 1,
              birthDate: 1,
              citizenship: 1,
              birthplace: 1,
              documentNumber: 1,
              issuedBy: 1,
              issueDate: 1,
              expiryDate: 1,
            },
          },
        ],
        as: "person",
      },
    },
    { $unwind: "$person" },
    {
      $replaceWith: {
        $mergeObjects: [
          "$person",
          {
            membership: "$membership",
            registration: "$registration",
            total: { $add: ["$membership", "$registration"] },
          },
        ],
      },
    },
  ]);
}

async function addRoster(
  book: ExcelJS.Workbook,
  type: RosterType,
  heading: ReportHeading,
  f: Filters,
) {
  const people =
    type === "urshyk"
      ? await republicanPayers(f.year, f.region)
      : await Participant.aggregate(
          memberPipeline(
            filtersSchema.parse({ year: f.year, region: f.region }),
          ),
        );
  const totals =
    type === "urshyk"
      ? republicanAmountColumns.map(({ header, key }) => ({
          label: header,
          amount: people.reduce((sum, p) => sum + p[key], 0),
        }))
      : [];
  const sheet = startTable(
    book,
    "Қатысушылар",
    heading,
    f.year,
    rosterColumns[type],
    totals,
  );
  showParticipantCount(sheet, people.length);
  people.sort(
    (a, b) =>
      (type === "awards"
        ? kkCollator.compare(regionLabel(a.region), regionLabel(b.region))
        : 0) ||
      kkCollator.compare(documentName(a), documentName(b)) ||
      String(a._id).localeCompare(String(b._id)),
  );
  for (const p of people) {
    if (type !== "awards") {
      const latin = [p.lastNameLatin, p.firstNameLatin]
        .filter(Boolean)
        .join(" ")
        .toUpperCase();
      const native = reportName(
        documentName(p) || p.fullNameKk || p.fullNameRu || "",
      );
      const names = [latin, native]
        .map((name: string) => name.trim().replace(/\s+/g, " "))
        .filter(
          (name, i, all) =>
            name &&
            (i === 0 ||
              name.localeCompare(all[0], "kk", { sensitivity: "accent" }) !==
                0),
        );
      const birthDate = dateSchema.safeParse(p.birthDate);
      const issuedBy = validIdentityIssuer(p.issuedBy)
        ? reportDocumentText(p.issuedBy)
        : "";
      const row = sheet.addRow({
        name: names.join("\n"),
        ...(type === "urshyk"
          ? {
              membership: p.membership / 100,
              registration: p.registration / 100,
              total: p.total / 100,
            }
          : {}),
        citizenship: reportDocumentText(p.citizenship ?? ""),
        birthplace: reportDocumentText(p.birthplace ?? ""),
        documentNumber:
          p.documentNumber == null ? "" : String(p.documentNumber),
        issuedBy,
        validity:
          p.issueDate || p.expiryDate
            ? validityPeriod(p.issueDate, p.expiryDate)
            : "",
      });
      if (birthDate.success) setPaymentDate(row, "birthDate", birthDate.data);
      const number = row.getCell("documentNumber");
      number.alignment = { ...number.alignment, horizontal: "center" };
      continue;
    }
    sheet.addRow({
      name: reportName(documentName(p)),
      region: reportRegion(p.region),
      village: reportName(p.village ?? ""),
    });
  }
  finishCompactReport(sheet);
}

function addAgeBreakdown(
  book: ExcelJS.Workbook,
  heading: ReportHeading,
  f: Filters,
  regions: Map<string, RegionCounts>,
  count: number,
) {
  const breakdown = startTable(
    book,
    "Аймақ пен жас",
    {
      title: `${heading.title} · Аймақ пен жас`,
      purpose: "Таңдалған тізімдегі адамдардың жас санаттары.",
    },
    f.year,
    [
      { header: "Аймақ", key: "region", width: 23 },
      ...AGE_LABELS.map((header, index) => ({
        header,
        key: `age${index}`,
        width: 15,
      })),
      { header: "Жасы көрсетілмеген", key: "unknownAge", width: 13 },
      { header: "Барлығы", key: "total", width: 11 },
    ],
  );
  for (const entry of districtCounts(regions)) {
    if (f.region && f.region !== entry.region) continue;
    breakdown.addRow({
      ...entry,
      region: reportRegion(entry.region) || "Аймағы көрсетілмеген",
      ...Object.fromEntries(
        entry.ages.map((value, index) => [`age${index}`, value]),
      ),
    });
  }
  showParticipantCount(breakdown, count);
  finishCompactReport(breakdown);
}

export async function makeReport(
  type: ReportType,
  f: Filters,
  category?: ReportCategory,
) {
  const book = new ExcelJS.Workbook();
  book.creator = "Бірлік";
  book.created = new Date();
  const heading: ReportHeading = {
    title: REPORT_TITLES[type],
    purpose: purposes[type],
  };
  if (type === "members" && !f.region) heading.title = MANGYSTAU_LIST_TITLE;
  if (type === "mangystau-district" && f.region)
    heading.title = `${regionLabel(f.region)} · Қатысушылар тізімі`;
  if (type === "event-payments" && category)
    heading.title += ` · ${category.name}`;
  const territory = reportRegion(f.region) || "Маңғыстау облысы";
  if (regionalReports.includes(type)) {
    heading.purpose += ` Аймақ — ${territory}.`;
  }
  if (type === "members") {
    const sheet = startTable(book, "Есеп", heading, f.year, [
      { header: "Аты-жөні", key: "name", width: 22 },
      { header: "Латынша аты-жөні", key: "latinName", width: 17 },
      { header: "Туған күні", key: "birthDate", width: 11 },
      { header: "Жасы", key: "age", width: 5 },
      { header: "Жас санаты", key: "ageLabel", width: 11 },
      { header: "Аймақ", key: "region", width: 16 },
      { header: "Елді мекен", key: "village", width: 12 },
      { header: "Телефон", key: "phone", width: 14 },
      { header: "Жыл", key: "year", width: 6 },
      { header: "Төленді, ₸", key: "totalPaid", width: 10, money: true },
      { header: "Қалды, ₸", key: "remaining", width: 10, money: true },
      { header: "Артық төлем, ₸", key: "overpayment", width: 10, money: true },
      { header: "Мәртебе", key: "status", width: 10 },
      { header: "Мәліметтер", key: "completeness", width: 11 },
    ]);
    const documents = startTable(
      book,
      "Құжаттар мен ескертпелер",
      {
        title: `${heading.title} · Құжаттар мен ескертпелер`,
        purpose:
          "Жеке куәлік деректері негізгі тізімдегі нөмірлерімен берілген.",
      },
      f.year,
      [
        { header: "Аты-жөні", key: "name", width: 25 },
        { header: "ЖСН", key: "iin", width: 15 },
        { header: "Куәлік нөмірі", key: "documentNumber", width: 15 },
        { header: "Кім берді", key: "issuedBy", width: 22 },
        { header: "Жарамдылық мерзімі", key: "validityPeriod", width: 16 },
        { header: "Ескертпе", key: "notes", width: 35 },
      ],
    );
    const regions = new Map<string, RegionCounts>();
    let count = 0;
    for await (const row of Participant.aggregate(memberPipeline(f)).cursor()) {
      const name = reportName(documentName(row)).replace(/\s+/gu, " ");
      const phone = (row.phone ?? "").trim().replace(/\s+/gu, " ");
      const ageLabel = AGE_LABELS[row.ageGroup as keyof typeof AGE_LABELS];
      sheet.addRow({
        ...row,
        name,
        latinName: [row.lastNameLatin, row.firstNameLatin]
          .filter(Boolean)
          .join(" ")
          .replace(/\s+/gu, " ")
          .toUpperCase(),
        region: reportRegion(row.region).replace(
          /^Маңғ\. обл\.,\s+/u,
          "Маңғ. обл.,\n",
        ),
        village: reportName(row.village ?? "").replace(/\s+/gu, " "),
        phone: /^\+?[0-9() -]+$/u.test(phone) ? phone.replace(/ /g, "") : phone,
        completeness: missingParticipantFields(row).length
          ? "Толық емес"
          : "Толық",
        year: f.year,
        totalPaid: row.totalPaid / 100,
        remaining: row.remaining / 100,
        overpayment: row.overpayment / 100,
        ageLabel:
          typeof ageLabel === "string"
            ? ageLabel.replace(" және ", "\nжәне ")
            : "Жасы көрсетілмеген",
        status: STATUS_LABELS[row.status as keyof typeof STATUS_LABELS],
      });
      documents.addRow({
        name,
        iin: row.iin,
        documentNumber: row.documentNumber,
        issuedBy: reportDocumentText(row.issuedBy ?? ""),
        validityPeriod: validityPeriod(row.issueDate, row.expiryDate),
        notes: row.notes,
      });
      countParticipant(regions, row.region || "", row.ageGroup ?? null);
      count++;
    }
    showParticipantCount(sheet, count);
    finishCompactReport(sheet, {
      bodyLineLimits: {
        name: 2,
        latinName: 2,
        ageLabel: 2,
        region: 2,
        village: 2,
        phone: 1,
        status: 2,
      },
    });
    showParticipantCount(documents, count);
    finishCompactReport(documents);
    addAgeBreakdown(book, heading, f, regions, count);
  } else if (
    type === "mangystau-oblast" ||
    type === "mangystau-district" ||
    type === "event-payments"
  ) {
    const event = type === "event-payments";
    const byRegion = type !== "mangystau-oblast";
    if (event && !category)
      throw new Error("An event payment category is required");
    if (!byRegion) await backfillRegistrationNumbers();
    const dateRange = { $gte: `${f.year}-01-01`, $lt: `${f.year + 1}-01-01` };
    const region = type === "mangystau-district" ? f.region : "";
    const registrationIds = findRegistrationCategoryIds();
    const isRegistration = category && registrationFeeName.test(category.name);
    const categoryMatch = category
      ? {
          paymentKind: "additional",
          ...(isRegistration
            ? registrationPaymentMatch(await registrationIds)
            : {
                $or: [
                  { paymentCategoryId: new Types.ObjectId(category.id) },
                  {
                    paymentCategoryId: null,
                    paymentCategoryName: category.name,
                  },
                ],
              }),
        }
      : {};
    const [people, payments, otherIncome, configuredCategories] =
      await Promise.all([
        event
          ? []
          : Participant.find({
              deletedAt: null,
              archivedAt: null,
              siteHiddenAt: null,
              ...(region ? { region } : {}),
            })
              .select(reportPersonProjection)
              .lean(),
        reportPayments(
          {
            paymentDate: dateRange,
            ...categoryMatch,
          },
          region,
          registrationIds,
        ),
        !byRegion
          ? Finance.find({ type: "income", voidedAt: null, date: dateRange })
              .sort({ date: -1, _id: -1 })
              .select("date category amount description")
              .lean()
          : undefined,
        byRegion ? undefined : PaymentCategory.distinct("name"),
      ]);
    if (byRegion && !event)
      heading.purpose += category
        ? ` Төлем түрі — ${isRegistration ? registrationFeeLabel : category.name}.`
        : " Мүшелік жарна мен барлық қосымша төлемдер қамтылған.";
    addPaymentTables(book, heading, f.year, payments, {
      people,
      byRegion,
      category: byRegion ? category : undefined,
      otherIncome,
      configuredCategories,
    });
    if (type === "mangystau-district") {
      const regions = new Map<string, RegionCounts>();
      for (const person of people)
        countParticipant(
          regions,
          region,
          ageGroup(ageAt(person.birthDate || "")),
        );
      addAgeBreakdown(book, heading, f, regions, people.length);
    }
  } else if (
    type === "awards" ||
    type === "urshyk" ||
    type === "international"
  ) {
    await addRoster(book, type, heading, f);
  } else if (type === "payments") {
    // The unfiltered ledger includes tombstones (archive state is cleared
    // on deletion). Personal filters only apply to identifiable profiles.
    const overall =
      f.archived !== "true" && !f.region && !f.age && !f.q.trim() && !f.status;
    const memberIds = overall
      ? await Participant.distinct("_id", { archivedAt: null })
      : (
          await Participant.aggregate([
            ...memberPipeline(f),
            { $project: { _id: 1 } },
          ])
        ).map((m) => m._id);
    const payments = await reportPayments({
      year: f.year,
      participantId: { $in: memberIds },
    });
    addPaymentTables(book, heading, f.year, payments);
  } else if (type === "financial") {
    const summary = await financialSummary(f.year);
    const sheet = startTable(book, "Есеп", heading, f.year, [
      { header: "Көрсеткіш", key: "label", width: 28 },
      { header: "Сома, ₸", key: "amount", width: 14, money: true },
    ]);
    for (const [key, label] of Object.entries({
      membership: "Мүшелік жарналар",
      additional: "Қосымша төлемдер",
      income: "Өзге кірістер",
      totalIncome: "Жалпы кіріс",
      expense: "Жалпы шығыс",
      balance: "Есептік қалдық",
    }))
      sheet.addRow({ label, amount: (summary as any)[key] / 100 });
    finishCompactReport(sheet);
  } else {
    const sheet = startTable(book, "Есеп", heading, f.year, [
      { header: "Күні мен уақыты (Астана)", key: "date", width: 20 },
      { header: "Санат", key: "category", width: 21 },
      { header: "Сома, ₸", key: "amount", width: 14, money: true },
      { header: "Түсініктеме", key: "description", width: 37 },
    ]);
    const dateRange = { $gte: `${f.year}-01-01`, $lt: `${f.year + 1}-01-01` };
    const manual = await Finance.find({
      type,
      voidedAt: null,
      date: dateRange,
    }).lean();
    const entries = manual.map((row) => ({
      day: row.date || "",
      time: "",
      category: row.category,
      description: row.description,
      amount: row.amount || 0,
    }));
    if (type === "income") {
      const [received, ids] = await Promise.all([
        Payment.find({ voidedAt: null, paymentDate: dateRange }).lean(),
        findRegistrationCategoryIds(),
      ]);
      const registrationKeys = new Set(ids.map(String));
      for (const row of received)
        entries.push({
          day: row.paymentDate || "",
          time: row.paymentTime || "",
          category: paymentCategoryDisplay(row, registrationKeys),
          description: row.recipientName,
          amount: row.amount || 0,
        });
    }
    entries.sort(
      (a, b) => b.day.localeCompare(a.day) || b.time.localeCompare(a.time),
    );
    for (const entry of entries) {
      const row = sheet.addRow({ ...entry, amount: entry.amount / 100 });
      setPaymentDate(row, "date", entry.day, entry.time);
    }
    finishCompactReport(sheet);
  }
  return book.xlsx.writeBuffer();
}
