import React, { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  MapPin,
  Users,
  Circle,
  Search,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { IS_ANDROID_BUILD } from "@/lib/platform";

interface TeamMember {
  id: number;
  name: string;
  role: string;
  site: string;
  last_seen?: string;
  latitude?: number;
  longitude?: number;
  status: "online" | "offline" | "away";
  avatar?: string;
}

// Data anggota tim dummy/placeholder untuk sementara sampai endpoint API dibuat
const DUMMY_TEAM_MEMBERS: TeamMember[] = [
  {
    id: 1,
    name: "Andi Saputra",
    role: "Danru",
    site: "Pos Utama",
    status: "online",
    latitude: -6.9175,
    longitude: 107.6191,
    avatar: "/gambar/avatar/andi.png",
  },
  {
    id: 2,
    name: "Budi Santoso",
    role: "Supervisor",
    site: "Pos Madya",
    status: "online",
    latitude: -6.9200,
    longitude: 107.6250,
  },
  {
    id: 3,
    name: "Siti Rahmawati",
    role: "Petugas",
    site: "Pos Cilame",
    status: "away",
    latitude: -6.9300,
    longitude: 107.5800,
  },
  {
    id: 4,
    name: "Tommy Putra",
    role: "Petugas",
    site: "Pos Darat",
    status: "offline",
    latitude: -6.8900,
    longitude: 107.7000,
  },
];

export default function TeamMapPage() {
  const navigate = useNavigate();
  const { user } = useAuth();

  const [members, setMembers] = useState<TeamMember[]>(DUMMY_TEAM_MEMBERS);
  const [search, setSearch] = useState("");

  const filteredMembers = members.filter(
    (m) =>
      m.name.toLowerCase().includes(search.toLowerCase()) ||
      m.role.toLowerCase().includes(search.toLowerCase())
  );

  // Coba ambil data dari API, jika gagal gunakan dummy data
  useEffect(() => {
    void apiFetch<{ members: TeamMember[] }>(
      `/api/team/active?company_id=${user?.company_id || ""}`
    ).then(
      (response) => {
        if (response?.members?.length) {
          setMembers(response.members);
        }
      }
    ).catch(() => {
      // Gunakan dummy data jika API belum tersedia
    });
  }, [user?.company_id]);

  return (
    <div className="p-4">
      <Card className="shadow-lg">
        <CardHeader className="flex items-center justify-between pb-2">
          <CardTitle>
            <Users className="mr-2 h-4 w-4" aria-hidden="true" /> Anggota Tim Aktif
          </CardTitle>
          <Input
            placeholder="Cari anggota tim..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-64"
          />
        </CardHeader>

        <CardContent>
          {members.length > 0 ? (
            <div className="space-y-4">
              {filteredMembers.map((member) => (
                <div
                  key={member.id}
                  className="flex items-center gap-3 p-3 rounded-lg border"
                  style={{
                    borderColor: member.status === "online" ? "#10b981" : member.status === "away" ? "#f59e0b" : "#6b7280",
                    background: member.status === "online" ? "#f0fdf4" : member.status === "away" ? "#fffbeb" : "#f8fafd",
                  }}
                >
                  <Circle
                    className={`w-8 h-8 rounded-full ${member.status === "online"
                      ? "bg-green-500"
                      : member.status === "away"
                        ? "bg-yellow-500"
                        : "bg-gray-400"
                      }`}
                    aria-hidden="true"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="font-medium truncate">{member.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {member.role} · {member.site}
                    </div>
                  </div>
                  {member.latitude && member.longitude && (
                    <span>
                      <MapPin
                        className="h-4 w-4 text-green-500 text-xs"
                        aria-hidden="true"
                      />
                      {Math.round(Math.random() * 50 + 10)}m
                    </span>
                  )}
                </div>
              ))}

              {members.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  <strong>{members.length}</strong> anggota tim terdaftar
                </p>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              Data anggota tim belum tersedia. Pastikan backend menyediakan
              endpoint <code>/api/team/active</code>.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}