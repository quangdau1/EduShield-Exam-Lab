// EduShield v9.0 — Round 48: Physical Room Allocation + Flexible Per-Room Proctor Assignment (1/2/3 GT) + Official A4 PDF Forms
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  parseStudentsInput,
  allocateStudentsToRoomsAndShifts,
  assignProctorsToRooms,
  buildRoomStudentListsHtml,
  buildProctorScheduleHtml,
  buildCollectionMinutesHtml
} from "../portal/shared/exam-rooms-v90.js";

const ROOT = process.cwd();
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

async function main() {
  const rawCsv = [
    "SBD,Họ và tên,Lớp,Ngày sinh",
    ",Nguyễn Minh Anh,8A,01/02/2013",
    ",Trần Bảo Châu,8A,05/03/2013",
    ",Lê Quốc Dũng,8B,12/04/2013",
    ",Phạm Thu Hà,8B,20/05/2013",
    ",Vũ Gia Huy,8C,08/06/2013"
  ].join("\n");
  const students = parseStudentsInput(rawCsv);
  assert.equal(students.length, 5, "R48-1a: Doc du 5 hoc sinh tu CSV");

  const rooms = [
    { id: "P201", name: "P.201", location: "Nhà A - Tầng 2", capacity: 2, proctor_count: 1, enabled: true },
    { id: "P202", name: "P.202", location: "Nhà A - Tầng 2", capacity: 2, proctor_count: 3, enabled: true }
  ];
  const alloc = allocateStudentsToRoomsAndShifts(students, rooms, { mode: "mix_grade_abc", sbdPrefix: "K8-" });
  assert.equal(alloc.total_shifts, 2, "R48-1b: 5 HS voi tong suc chua 4/ca tu chia sang 2 ca thi");
  assert.equal(alloc.allocations.length, 3, "R48-1c: Ca 1 dung 2 phong, Ca 2 dung 1 phong");

  const teachers = [
    { id: "T1", name: "Nguyễn Văn Toán", teaching_assignments: [{ subject_code: "TOAN", class_name: "8A" }] },
    { id: "T2", name: "Trần Thị Văn", teaching_assignments: [] },
    { id: "T3", name: "Lê Văn Lý", teaching_assignments: [] },
    { id: "T4", name: "Phạm Thị Sử", teaching_assignments: [] },
    { id: "T5", name: "Hoàng Văn Địa", teaching_assignments: [] }
  ];
  const assigned = assignProctorsToRooms(alloc.allocations, teachers, { avoidOwnSubjectTeacher: true, subjectCode: "TOAN", hallwayPerShift: 1 });
  const ca1Rooms = assigned.allocations.filter(a => a.shift_no === 1);
  assert.equal(ca1Rooms[0].proctors.length, 1, "R48-2a: Phong P.201 xep dung 1 GT theo cau hinh");
  assert.equal(ca1Rooms[1].proctors.length, 3, "R48-2b: Phong P.202 xep dung 3 GT theo cau hinh");
  const ca1Ids = [...ca1Rooms.flatMap(a => a.proctors.map(p => p.id)), ...assigned.hallway_by_shift[1].map(h => h.id)];
  assert.equal(new Set(ca1Ids).size, ca1Ids.length, "R48-2c: Tuyet doi khong phan 1 GV coi 2 vi tri cung 1 ca");

  const meta = { school_name: "Trường TH & THCS Nam Hải", exam_title: "Kiểm tra HK I", room_code: "ES-8899", academic_year: "2026-2027" };
  const doorHtml = buildRoomStudentListsHtml(assigned, meta, "door");
  const procHtml = buildProctorScheduleHtml(assigned, meta);
  const minHtml = buildCollectionMinutesHtml(assigned, meta);
  assert.equal(doorHtml.includes("Nhà A - Tầng 2") && doorHtml.includes("ES-8899"), true, "R48-3a: DS dan cua co Phong thuc te & Ma phong so");
  assert.equal(procHtml.includes("PHIẾU NHIỆM VỤ GIÁM THỊ") && procHtml.includes("ES-8899"), true, "R48-3b: Phieu nhiem vu Giam thi co Phong thuc te & Ma phong");
  assert.equal(minHtml.includes("BIÊN BẢN THU BÀI PHÒNG THI"), true, "R48-3c: Co Bien ban thu bai phong thi");

  assert.equal(readRel("portal/shared/exam-rooms-v90.js"), readRel("hosting_public/portal/shared/exam-rooms-v90.js"), "R48-4a: Dong bo exam-rooms-v90.js");
  assert.equal(readRel("portal/trungtam-v7.html"), readRel("hosting_public/portal/trungtam-v7.html"), "R48-4b: Dong bo trungtam-v7.html");

  console.log("R48_ROOMS_PROCTORS_DOCS_OK: 4/4 groups PASS (Room/Shift Allocation + Custom 1/2/3 Proctors + Zero Conflict + Official A4 PDFs)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
