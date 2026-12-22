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
  gdpt2018:   { label: "4 mức GDPT 2018 (NB • TH • VD • VDC)", levels: ["NB", "TH", "VD", "VDC"] },
  bloom_full: { label: "Thang Bloom mở rộng (NB • TH • VD • VDC • PT • ToH • ĐG • ST)", levels: ["NB", "TH", "VD", "VDC", "PT", "ToH", "ĐG", "ST"] }
};
export function getQHierarchy(q) {
  const rawTopic = String((q && q.topic) || "").trim();
  return {
    chapter: String((q && q.chapter) || "").trim() || rawTopic || "(Chưa phân chương)",
    lesson: String((q && q.lesson) || "").trim() || "(Chưa phân bài)",
    question_set: String((q && q.question_set) || "").trim() || "(Bộ mặc định)",
    question_form: String((q && q.question_form) || "").trim() || "(Dạng chung)"
  };
}