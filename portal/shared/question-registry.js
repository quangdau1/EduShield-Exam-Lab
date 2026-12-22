export const QUESTION_TYPES = [
  { id: "mc",    short: "TN",   label: "Nhiều lựa chọn", defaultPts: 0.25, active: true,  autoGrade: true  },
  { id: "tf",    short: "Đ/S",  label: "Đúng / Sai",     defaultPts: 1.00, active: true,  autoGrade: true  },
  { id: "short", short: "Ngắn", label: "Trả lời ngắn",   defaultPts: 0.50, active: true,  autoGrade: true  },
  { id: "essay", short: "TL",   label: "Tự luận",        defaultPts: 1.50, active: true,  autoGrade: false }
];
export const UPCOMING_SPECIAL_TYPES = [
  { id: "listening",  subject: "Ngoại ngữ", label: "Nghe hiểu (Audio)" },
  { id: "cloze",      subject: "Ngoại ngữ", label: "Điền khuyết đoạn văn" },
  { id: "matching",   subject: "Ngoại ngữ", label: "Nối cột / Sắp xếp câu" },
  { id: "reading_lv", subject: "Ngữ Văn",   label: "Đọc hiểu ngữ liệu chùm" },
  { id: "code_lab",   subject: "Tin học",   label: "Truy vết mã / Thực hành" }
];
export const BLOOM_MODES = {
  gdpt2018:   { label: "4 mức GDPT 2018 (NB - TH - VD - VDC)", levels: ["NB", "TH", "VD", "VDC"] },
  bloom_full: { label: "Thang Bloom mở rộng (NB - TH - VD - VDC - PT - ToH - ĐG - ST)", levels: ["NB", "TH", "VD", "VDC", "PT", "ToH", "ĐG", "ST"] }
};
export function getQHierarchy(q) {
  const fPath = Array.isArray(q && q.folder_path) ? q.folder_path.filter(Boolean) : [];
  if (fPath.length) {
    return {
      chapter: fPath[0] || "Chưa phân loại",
      lesson: fPath[1] || fPath[0] || "Chung",
      question_set: fPath.slice(2).join(" › ") || "Chung",
      question_form: "",
      path: fPath,
      isUnassigned: false
    };
  }
  const rawTopic = String((q && q.topic) || "").trim();
  let chapter = String((q && q.chapter) || "").trim();
  let lesson = String((q && q.lesson) || "").trim();
  if (!chapter && rawTopic) {
    const parts = rawTopic.split(/\s*(?:—| - | › )\s*/);
    chapter = (parts[0] || "").trim();
    if (!lesson && parts[1]) lesson = parts[1].trim();
  }
  const grp = String((q && (q.question_set || q.question_form)) || "").trim();
  const path = [chapter, lesson, grp].filter(Boolean);
  return {
    chapter: chapter || "Chưa phân loại",
    lesson: lesson || (chapter ? "Chung" : "Chưa phân bài"),
    question_set: grp || "Chung",
    question_form: "",
    path,
    isUnassigned: !chapter
  };
}