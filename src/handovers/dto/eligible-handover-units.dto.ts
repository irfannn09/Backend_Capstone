import { InventoryUnit } from '../../inventory/entities/inventory-unit.entity';

/** Ringkasan unit yang boleh dipilih/dipindai saat handover. */
export class EligibleHandoverUnitDto {
  id!: string;
  inventoryCode!: string;
  barcode!: string;
  serialNumber!: string | null;
  currentCondition!: string;
  availabilityStatus!: string;
  itemType!: {
    id: string;
    name: string;
    itemClass: string;
    unitName: string;
  } | null;
  location!: { id: string; name: string } | null;

  static from(unit: InventoryUnit): EligibleHandoverUnitDto {
    return {
      id: unit.id,
      inventoryCode: unit.inventoryCode,
      barcode: unit.barcode,
      serialNumber: unit.serialNumber,
      currentCondition: unit.currentCondition,
      availabilityStatus: unit.availabilityStatus,
      itemType: unit.itemType
        ? {
            id: unit.itemType.id,
            name: unit.itemType.name,
            itemClass: unit.itemType.itemClass,
            unitName: unit.itemType.unitName,
          }
        : null,
      location: unit.location
        ? { id: unit.location.id, name: unit.location.name }
        : null,
    };
  }
}

/** Daftar unit yang lolos validasi handover untuk satu item permintaan. */
export class EligibleHandoverUnitsResponseDto {
  requestId!: string;
  requestItemId!: string;
  itemTypeId!: string;
  itemTypeName!: string;
  quantityRequested!: number;
  units!: EligibleHandoverUnitDto[];
}

/** Hasil pemindaian barcode yang sudah divalidasi untuk item permintaan. */
export class ResolvedHandoverUnitResponseDto {
  requestId!: string;
  requestItemId!: string;
  quantityRequested!: number;
  unit!: EligibleHandoverUnitDto;
}
