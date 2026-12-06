#!/usr/bin/env bash
# B sunucusu öncesi Oracle Cloud ön kontrolü — YALNIZ OKUR.
# Bu betik hiçbir kaynak oluşturmaz, değiştirmez ya da silmez: yalnız "get" / "list" / "resource-availability"
# çağrıları yapar. OCI Cloud Shell'de (oci CLI hazır, kimlik otomatik) çalıştırın:
#
#   bash oci_on_kontrol.sh <COMPARTMENT_OCID> [A_INSTANCE_OCID] [B_INSTANCE_OCID]
#
# Çıktıyı (gizli bilgi içermez: OCID, limit sayıları, IP'ler) bana iletin; değerlendirmesini ben yaparım.
set -euo pipefail

COMP="${1:-}"
A_INST="${2:-}"
B_INST="${3:-}"
if [[ -z "$COMP" ]]; then
  echo "Kullanım: bash $0 <COMPARTMENT_OCID> [A_INSTANCE_OCID] [B_INSTANCE_OCID]" >&2
  exit 2
fi
command -v oci >/dev/null || { echo "oci CLI bulunamadı (Cloud Shell'de çalıştırın)." >&2; exit 2; }

TENANCY="${OCI_TENANCY:-$(oci iam compartment get --compartment-id "$COMP" --query 'data."compartment-id"' --raw-output 2>/dev/null || true)}"
hr() { printf '\n== %s\n' "$*"; }

hr "Bölge ve erişilebilirlik alanları"
oci iam availability-domain list --compartment-id "$COMP" --query 'data[].name' --output table

hr "A1 kotası (Standard A1 çekirdek ve bellek) — her erişilebilirlik alanı için"
for AD in $(oci iam availability-domain list --compartment-id "$COMP" --query 'data[].name' --raw-output | tr -d '[]",'); do
  for LIMIT in standard-a1-core-count standard-a1-memory-count; do
    printf '%s %s: ' "$AD" "$LIMIT"
    oci limits resource-availability get --service-name compute --limit-name "$LIMIT" \
      --compartment-id "${TENANCY:-$COMP}" --availability-domain "$AD" \
      --query 'data.{kullanilan:used,kullanilabilir:available}' --output json | tr -d '\n '
    echo
  done
done

hr "Diskler (ücretsiz kota: toplam 200 GB önyükleme + blok disk) — her erişilebilirlik alanı için"
for AD in $(oci iam availability-domain list --compartment-id "$COMP" --query 'data[].name' --raw-output | tr -d '[]",'); do
  oci bv boot-volume list --compartment-id "$COMP" --availability-domain "$AD" \
    --query 'data[?"lifecycle-state"!=`TERMINATED`].{tur:`onyukleme`,ad:"display-name",gb:"size-in-gbs"}' --output table 2>/dev/null || true
done
oci bv volume list --compartment-id "$COMP" \
  --query 'data[?"lifecycle-state"!=`TERMINATED`].{tur:`blok`,ad:"display-name",gb:"size-in-gbs"}' --output table 2>/dev/null || true

hr "VCN'ler"
oci network vcn list --compartment-id "$COMP" --query 'data[].{ad:"display-name",cidr:"cidr-block",id:id}' --output table

hr "Subnet'ler (prohibit-public-ip-on-vnic = true olan özel subnettir)"
oci network subnet list --compartment-id "$COMP" \
  --query 'data[].{ad:"display-name",cidr:"cidr-block",ozel:"prohibit-public-ip-on-vnic",rt:"route-table-id"}' --output table

hr "Ağ geçitleri (NAT / Internet / Service)"
oci network nat-gateway list --compartment-id "$COMP" --query 'data[].{ad:"display-name",ip:"nat-ip",durum:"lifecycle-state"}' --output table || true
oci network internet-gateway list --compartment-id "$COMP" --query 'data[].{ad:"display-name",acik:"is-enabled"}' --output table || true
oci network service-gateway list --compartment-id "$COMP" --query 'data[].{ad:"display-name",durum:"lifecycle-state"}' --output table || true

hr "Ağ güvenlik grupları (NSG) ve kuralları"
for NSG in $(oci network nsg list --compartment-id "$COMP" --query 'data[].id' --raw-output | tr -d '[]",'); do
  echo "-- $(oci network nsg get --nsg-id "$NSG" --query 'data."display-name"' --raw-output)"
  oci network nsg rules list --nsg-id "$NSG" \
    --query 'data[].{yon:direction,proto:protocol,kaynak:source,hedef:destination,port:"tcp-options"."destination-port-range".min}' --output table
done

for INST in "$A_INST" "$B_INST"; do
  [[ -z "$INST" ]] && continue
  hr "Örnek: $INST (şekil, durum, VNIC ve genel IP)"
  oci compute instance get --instance-id "$INST" \
    --query 'data.{ad:"display-name",sekil:shape,ocpu:"shape-config".ocpus,bellek:"shape-config"."memory-in-gbs",durum:"lifecycle-state"}' --output table
  oci compute instance list-vnics --instance-id "$INST" \
    --query 'data[].{ozel_ip:"private-ip",genel_ip:"public-ip",subnet:"subnet-id"}' --output table
done

hr "Bütçeler (Pay As You Go öncesi uyarı kurulmuş mu?)"
oci budgets budget list --compartment-id "${TENANCY:-$COMP}" --query 'data[].{ad:"display-name",tutar:amount,harcanan:"actual-spend"}' --output table 2>/dev/null \
  || echo "(bütçe listesi okunamadı: yetki ya da kök bölme gerekebilir)"

hr "Bitti. Bu betik hiçbir şeyi değiştirmedi."
