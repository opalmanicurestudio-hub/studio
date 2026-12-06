// src/app/preview/what-if/page.tsx — A PRIVATE LOOK AT WHAT IF with sample numbers, for checking how the screens look
// while building (photographed on a phone and a computer, light and dark). Never in the live app: it's not found there.
import { notFound } from 'next/navigation';
import { PreviewWhatIf } from './PreviewWhatIf';

export default function Page() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <PreviewWhatIf />;
}
