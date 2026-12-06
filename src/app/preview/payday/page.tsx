// src/app/preview/payday/page.tsx — A PRIVATE LOOK AT PAYDAY WITH A STEADY PAY, with sample numbers, for checking how it
// looks while building (photographed on a phone and a computer). Never in the live app: it's not found there.
import { notFound } from 'next/navigation';
import { PreviewPayday } from './PreviewPayday';

export default function Page() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <PreviewPayday />;
}
