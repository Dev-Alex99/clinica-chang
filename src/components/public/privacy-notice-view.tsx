import type { PrivacyNotice, PrivacyNoticeSection } from "@/lib/privacy/privacy-notice-content";

function SectionTable({ section }: { readonly section: PrivacyNoticeSection }) {
  if (section.table === undefined) return null;
  const [first, second] = section.table.head;
  return (
    <div className="overflow-x-auto rounded-lg border border-neutral-200">
      <table className="w-full border-collapse text-left text-sm">
        <thead className="bg-neutral-50">
          <tr>
            <th scope="col" className="px-3 py-2 font-semibold text-neutral-800">
              {first}
            </th>
            <th scope="col" className="px-3 py-2 font-semibold text-neutral-800">
              {second}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-100">
          {section.table.rows.map(([label, value]) => (
            <tr key={label}>
              <td className="px-3 py-2 align-top text-neutral-800">{label}</td>
              <td className="px-3 py-2 align-top text-neutral-700">{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The clinic's patient privacy notice, as `/privacidade/<slug>` shows it. */
export function PrivacyNoticeView({ notice }: { readonly notice: PrivacyNotice }) {
  return (
    <article className="flex flex-col gap-8 rounded-lg border border-neutral-200 bg-white px-5 py-6 sm:p-8">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold text-balance text-neutral-900">{notice.title}</h1>
        <p className="text-sm text-neutral-600">{notice.footer}</p>
      </header>
      {notice.sections.map((section) => (
        <section
          key={section.id}
          id={section.id}
          aria-labelledby={`${section.id}-title`}
          className="flex flex-col gap-3"
        >
          <h2 id={`${section.id}-title`} className="text-lg font-semibold text-neutral-900">
            {section.title}
          </h2>
          {section.paragraphs.map((paragraph) => (
            <p key={paragraph} className="text-base text-pretty text-neutral-800">
              {paragraph}
            </p>
          ))}
          {section.items === undefined ? null : (
            <ul className="flex list-disc flex-col gap-1.5 pl-5 text-base text-neutral-800">
              {section.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          )}
          <SectionTable section={section} />
          {(section.closing ?? []).map((paragraph) => (
            <p key={paragraph} className="text-base text-pretty text-neutral-800">
              {paragraph}
            </p>
          ))}
        </section>
      ))}
    </article>
  );
}
