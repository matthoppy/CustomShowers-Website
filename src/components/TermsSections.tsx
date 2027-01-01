import { TERMS_SECTIONS } from "@/data/termsOfSale";

/** The terms of sale, for the terms page and, smaller, the footer's pop-up. */
const TermsSections = ({ compact = false }: { compact?: boolean }) => (
  <>
    {TERMS_SECTIONS.map((section, i) => (
      <section key={section.title}>
        <h2 className={compact ? "text-base font-semibold mb-1" : "text-xl font-semibold mb-2"}>
          {i + 1}. {section.title}
        </h2>
        <div className="space-y-2">
          {section.text?.map((t) => <p key={t}>{t}</p>)}
          {section.points && (
            <ul className={compact ? "list-disc pl-5 space-y-0.5" : "list-disc pl-6 space-y-1"}>
              {section.points.map((t) => <li key={t}>{t}</li>)}
            </ul>
          )}
          {section.after?.map((t) => <p key={t}>{t}</p>)}
        </div>
      </section>
    ))}
  </>
);

export default TermsSections;
