// src/app/preview/week/page.tsx — A PRIVATE LOOK AT THE WEEK'S ONE NUMBER on the planner with sample numbers, for checking
// how it looks while building (photographed on a phone and a computer, light and dark). Never in the live app: it's not
// found there.
import { notFound } from 'next/navigation';
import { PreviewWeek } from './PreviewWeek';

export default function Page() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <PreviewWeek />;
}
