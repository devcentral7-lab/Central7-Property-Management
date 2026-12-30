import { Document, Image, Line, Page, Path, Rect, Svg, Text, View, renderToBuffer } from "@react-pdf/renderer";
import type { PaymentVoucher } from "@/lib/payment-voucher-shared";
import { paymentVoucherDrawing, VOUCHER_PAPER, type VoucherDrawing } from "./payment-voucher-layout";

const PAGE_WIDTH = 595.28, PAGE_HEIGHT = 841.89;
const SCALE = PAGE_WIDTH / VOUCHER_PAPER.width;

function vector(commands: VoucherDrawing) {
  return <Svg viewBox={`0 0 ${VOUCHER_PAPER.width} ${VOUCHER_PAPER.height}`} width={PAGE_WIDTH} height={PAGE_HEIGHT} style={{ position: "absolute", left: 0, top: 0 }}>
    {commands.map((command, index) => {
      if (command.kind === "rect") return <Rect key={index} x={command.x} y={command.y} width={command.width} height={command.height} rx={command.radius} fill={command.fill || "none"} stroke={command.stroke || "none"} strokeWidth={1} />;
      if (command.kind === "line") return <Line key={index} x1={command.x1} y1={command.y1} x2={command.x2} y2={command.y2} stroke={command.color} strokeWidth={1} strokeDasharray={command.dashed ? "4 3" : undefined} />;
      if (command.kind === "path") return <Path key={index} d={command.d} transform={`translate(${command.x} ${command.y})`} fill={command.fill} opacity={command.opacity} />;
      if (command.kind === "image") return null;
      return <Text key={index} x={command.x} y={command.y} style={{ fontSize: command.size, fontFamily: command.serif ? command.bold ? "Times-Bold" : "Times-Roman" : command.bold ? "Helvetica-Bold" : "Helvetica" }} fill={command.color} opacity={command.opacity} textAnchor={command.align || "start"}>{command.value}</Text>;
    })}
  </Svg>;
}

export async function renderPaymentVoucherPdf(voucher: PaymentVoucher) {
  const pages = paymentVoucherDrawing(voucher);
  return renderToBuffer(<Document title={`Payment Voucher ${voucher.voucher_no}`} author="Central7 (Pvt) Ltd">
    {pages.map((page, index) => {
      // Vector groups preserve the shared drawing order around the signature.
      const groups: (VoucherDrawing | VoucherDrawing[number])[] = [];
      let group: VoucherDrawing = [];
      for (const command of page.commands) {
        if (command.kind === "image") { if (group.length) groups.push(group); groups.push(command); group = []; }
        else group.push(command);
      }
      if (group.length) groups.push(group);
      return <Page key={index} size="A4" wrap={false}>
        <View style={{ width: PAGE_WIDTH, height: PAGE_HEIGHT, position: "relative" }}>
        {groups.map((item, itemIndex) => Array.isArray(item) ? <SvgGroup key={itemIndex} commands={item} /> : item.kind === "image" ? (
          // React PDF's Image is not an HTML img and has no alt attribute.
          // eslint-disable-next-line jsx-a11y/alt-text
          <Image key={itemIndex} src={voucher.signature_data} style={{ position: "absolute", left: item.x * SCALE, top: item.y * SCALE, width: item.width * SCALE, height: item.height * SCALE, objectFit: "contain", objectPositionX: 0, opacity: item.opacity ?? 1 }} />
        ) : null)}
        </View>
      </Page>;
    })}
  </Document>);
}

function SvgGroup({ commands }: { commands: VoucherDrawing }) {
  return vector(commands);
}
