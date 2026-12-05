import type { AdminSectionKey, AdminTarget } from "@/data/adminNav";

/** One thing a PrinterNotice lists: a link to where it is managed, or plain text. */
export interface NoticeItem {
  text: string;
  /** A short remark after the name: "default printer", "allowed printer". */
  note?: string;
  /** Where the thing is managed; plain text when there is no page for it. */
  section?: AdminSectionKey;
  id?: number;
  action?: "create";
  /** Parameters for the section, e.g. the printer a new template should start on. */
  params?: AdminTarget["params"];
}

export interface NoticeGroup {
  title: string;
  items: NoticeItem[];
}

/** What a PrinterNotice says. */
export interface Notice {
  header: string;
  /** One or two sentences: what cannot happen, and why. */
  text: string;
  groups: NoticeGroup[];
}
