import Image from "next/image";

export function HeroWorkbook() {
  return (
    <div className="hwb-panel" role="img" aria-label="A sample Unica workbook cover made for Leah, on top of a workbook page">
      <div className="hwb-book" aria-hidden="true">
        <div className="hwb-sheet hwb-back">
          <Image src="/whats-included/book/leah-page-3.webp" alt="" width={880} height={1139} sizes="460px" loading="eager" />
        </div>
        <div className="hwb-sheet hwb-page"><Image src="/whats-included/book/leah-cover.webp" alt="" width={880} height={1139} sizes="460px" loading="eager" /></div>
        <i className="hwb-fold" />
      </div>
    </div>
  );
}
