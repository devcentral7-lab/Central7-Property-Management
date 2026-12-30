import { paymentVoucherDrawing, VOUCHER_PAPER } from "@/lib/invoice/payment-voucher-layout";
import type { PaymentVoucher } from "@/lib/payment-voucher-shared";

export function VoucherPreview({ voucher }: { voucher: PaymentVoucher }) {
  return <article aria-label="Payment voucher preview" className="mx-auto w-full max-w-[838px] space-y-5">
    {paymentVoucherDrawing(voucher).map((page, pageIndex) => <svg key={pageIndex} role="img" aria-label={`Payment voucher ${voucher.voucher_no}${pageIndex ? ` — continuation ${pageIndex}` : ""}`} xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 ${VOUCHER_PAPER.width} ${VOUCHER_PAPER.height}`} className="h-auto w-full bg-white shadow-sm">
      {page.commands.map((command, index) => {
        if (command.kind === "rect") return <rect key={index} x={command.x} y={command.y} width={command.width} height={command.height} rx={command.radius} fill={command.fill || "none"} stroke={command.stroke || "none"} strokeWidth={1} />;
        if (command.kind === "line") return <line key={index} x1={command.x1} y1={command.y1} x2={command.x2} y2={command.y2} stroke={command.color} strokeWidth={1} strokeDasharray={command.dashed ? "4 3" : undefined} />;
        if (command.kind === "path") return <path key={index} data-voucher-watermark="true" d={command.d} transform={`translate(${command.x} ${command.y})`} fill={command.fill} opacity={command.opacity} aria-hidden />;
        if (command.kind === "image") return <image key={index} href={voucher.signature_data} x={command.x} y={command.y} width={command.width} height={command.height} opacity={command.opacity} preserveAspectRatio="xMinYMid meet" aria-label="Shared company signature" />;
        return <text key={index} x={command.x} y={command.y} xmlSpace="preserve" fontFamily={command.serif ? '"Times New Roman", Times, serif' : 'Arial, Helvetica, sans-serif'} fontSize={command.size} fontWeight={command.bold ? 700 : 400} fill={command.color} opacity={command.opacity} textAnchor={command.align || "start"} textLength={command.textWidth} lengthAdjust={command.textWidth ? "spacingAndGlyphs" : undefined}>{command.value}</text>;
      })}
    </svg>)}
  </article>;
}
