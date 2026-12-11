import { ItemClass } from '../common/enums';
import {
  buildBorrowReminderMessage,
  formatReminderDate,
  summarizePerUnitItems,
} from './notification-content';

const item = (
  name: string,
  itemClass: ItemClass,
  quantityRequested = 1,
  quantityHandedOver: number | null = null,
) => ({
  quantityRequested,
  quantityHandedOver,
  itemType: { name, itemClass },
});

describe('notification-content', () => {
  it('hanya meringkas item PER_UNIT dan mengabaikan CONSUMABLE', () => {
    const summary = summarizePerUnitItems([
      item('Laptop', ItemClass.PER_UNIT, 2, 2),
      item('Spidol', ItemClass.CONSUMABLE, 10, 10),
    ]);

    expect(summary.requiresPhysicalReturn).toBe(true);
    expect(summary.names).toEqual(['Laptop']);
    expect(summary.lineCount).toBe(1);
    expect(summary.quantity).toBe(2);
  });

  it('handover BHP murni tidak memerlukan pengembalian fisik', () => {
    const summary = summarizePerUnitItems([
      item('Spidol', ItemClass.CONSUMABLE, 10, 10),
      item('Kertas', ItemClass.CONSUMABLE, 5, 5),
    ]);

    expect(summary.requiresPhysicalReturn).toBe(false);
    expect(summary.names).toEqual([]);
    expect(summary.quantity).toBe(0);
  });

  it('pesan pengingat memuat request dan hanya nama PER_UNIT', () => {
    const message = buildBorrowReminderMessage({
      requestCode: 'BR-20261211-ABCDEFGH',
      endAt: new Date('2026-12-12T10:00:00+07:00'),
      itemNames: ['Laptop'],
    });

    expect(message).toContain('BR-20261211-ABCDEFGH');
    expect(message).toContain('Laptop');
    expect(message).not.toContain('Spidol');
    expect(message).toContain('Sarana dan Prasarana');
  });

  it('format tanggal memakai WIB meskipun server UTC', () => {
    expect(formatReminderDate(new Date('2026-12-12T03:00:00Z'))).toBe(
      '12 Des 2026 10.00 WIB',
    );
  });
});
