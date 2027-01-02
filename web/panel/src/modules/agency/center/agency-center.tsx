"use client";

import Center, { type CenterPage } from "@/shared/mobile/center";
import { Body } from "@/shared/mobile/parts";
import AgencyMain from "@/modules/agency/center/home";
import AgencyInfo from "@/modules/agency/center/info";
import AgencyEarningsPage from "@/modules/agency/center/earnings";
import TransferHistory from "@/modules/agency/center/transfers";
import InviteCenter, { InvitedAgencies } from "@/modules/agency/center/invite-center";
import { AgencyAnnouncement, AgencyTasks } from "@/modules/agency/center/duty";
import { AssistantGuide, AssistantList, AssistantMenu, InviteAssistant, ManageAssistant } from "@/modules/agency/center/assistants";
import { BroadcasterMenu, HostList, InviteHosts, InviteHistory, WelcomePacks } from "@/modules/agency/center/hosts";
import { PayTable } from "@/modules/agency/broadcasters/host-center";
import { t } from "@/shared/utils/i18n";

/** Uygulama içi Ajans Merkezi: "Ajansım" ana ekranı ve ondan açılan bütün sayfalar. */
export function AgencyCenter() {
  return (
    <Center
      panel="agency"
      alias={{ team: "assistants", referrals: "invitecenter" }}
      pages={(s): Record<string, CenterPage> => {
        const assistant = s.agencyRole !== "owner"; // yalnız sahibin sayfaları asistana kapalı (sunucu da reddeder)
        return {
          home: { title: t("Ajansım"), render: () => <AgencyMain /> },
          earnings: { title: t("Kazanç Dökümü"), render: () => <AgencyEarningsPage /> },
          info: { title: t("Ajans bilgisi"), render: () => <AgencyInfo /> },
          broadcasters: { title: t("Yayıncı Merkezi"), render: () => <BroadcasterMenu /> },
          hosts: { title: t("Yayıncılarım"), render: (p) => <HostList start={p} /> },
          invite: { title: t("Yayıncı davet et"), render: () => <InviteHosts /> },
          invites: { title: t("Davet geçmişi"), render: () => <InviteHistory /> },
          assistants: { title: t("Ajans Asistan Merkezi"), render: () => <AssistantMenu />, hidden: assistant },
          myassistants: { title: t("Ajans Asistanlarım"), render: () => <AssistantList />, hidden: assistant },
          assistant: { title: t("Yönet"), render: (p) => <ManageAssistant id={p} />, hidden: assistant },
          inviteassistant: { title: t("Ajans Asistanı Davet Et"), render: () => <InviteAssistant />, hidden: assistant },
          removeassistant: { title: t("Asistanı Kaldır"), render: () => <AssistantList remove />, hidden: assistant },
          guide: { title: t("Kılavuz"), render: () => <AssistantGuide />, hidden: assistant },
          transfers: { title: t("Transfer geçmişi"), render: () => <TransferHistory /> },
          announcement: { title: t("Ajans Duyurusu"), render: () => <AgencyAnnouncement /> },
          tasks: { title: t("Ajans görevi"), render: () => <AgencyTasks /> },
          invitecenter: { title: t("Davet Merkezi"), render: () => <InviteCenter />, hidden: assistant },
          invited: { title: t("Davet ettiğim ajanslar"), render: () => <InvitedAgencies />, hidden: assistant },
          welcome: { title: t("Hoş geldin paketi"), render: () => <WelcomePacks />, hidden: assistant },
          paytable: { title: t("Maaş tablosu"), render: () => <Body><PayTable agency /></Body> },
        };
      }}
    />
  );
}

/** Profildeki "Davet Merkezi" simgesi: aynı sayfa, ayrı pencerede. */
export function InviteCenterApp() {
  return (
    <Center
      panel="agency"
      pages={() => ({
        home: { title: t("Davet Merkezi"), render: () => <InviteCenter standalone /> },
        invited: { title: t("Davet ettiğim ajanslar"), render: () => <InvitedAgencies /> },
      })}
    />
  );
}
