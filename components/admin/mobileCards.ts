/**
 * Turns an admin <table> into a list of cards below the `lg` breakpoint, from the
 * same markup as the desktop table, so no column or action is lost on a phone.
 *
 * Cells: `data-primary` = card title, `data-label="…"` = labelled line,
 * `data-actions` = row of touch-sized buttons. Cells without any (empty or
 * loading rows) keep their own layout.
 */
export const MOBILE_CARDS = [
  "max-lg:block max-lg:[&_thead]:hidden max-lg:[&_tbody]:block",
  "max-lg:[&_tr]:flex max-lg:[&_tr]:flex-col max-lg:[&_tr]:gap-2 max-lg:[&_tr]:p-4",
  "max-lg:[&_td]:block max-lg:[&_td]:p-0",
  "max-lg:[&_td[data-primary]]:order-first max-lg:[&_td[data-primary]]:text-left",
  "max-lg:[&_td[data-label]]:grid max-lg:[&_td[data-label]]:max-w-none max-lg:[&_td[data-label]]:grid-cols-[auto_minmax(0,1fr)]",
  "max-lg:[&_td[data-label]]:items-center max-lg:[&_td[data-label]]:justify-items-end max-lg:[&_td[data-label]]:gap-x-4 max-lg:[&_td[data-label]]:text-right",
  "max-lg:[&_td[data-label]]:whitespace-normal max-lg:[&_td[data-label]]:break-words max-lg:[&_td[data-label]>*]:col-start-2",
  "max-lg:[&_td[data-label]]:before:content-[attr(data-label)] max-lg:[&_td[data-label]]:before:font-sans max-lg:[&_td[data-label]]:before:text-xs max-lg:[&_td[data-label]]:before:font-medium max-lg:[&_td[data-label]]:before:text-slate-500",
  "max-lg:[&_td[data-actions]]:empty:hidden max-lg:[&_td[data-actions]>div]:opacity-100",
  "max-lg:[&_td[data-actions]_button]:inline-flex max-lg:[&_td[data-actions]_button]:min-h-10 max-lg:[&_td[data-actions]_button]:min-w-10 max-lg:[&_td[data-actions]_button]:items-center max-lg:[&_td[data-actions]_button]:justify-center",
].join(" ");
