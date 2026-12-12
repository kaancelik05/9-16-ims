import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';

import { AsanaApiService } from '../../../../core/asana/asana-api.service';
import { AuthService } from '../../../../core/auth/auth.service';
import { CampaignContextService } from '../../../../core/campaign/campaign-context.service';
import { supabase } from '../../../../core/supabase/supabase-client';
import { timeAgo } from '../../../../shared/utils/format';
import { TranslatePipe } from '../../../../shared/pipes/t.pipe';

interface TeamRow {
  id: string;
  email: string;
  full_name: string | null;
  role: 'admin' | 'manager' | 'viewer';
  created_at: string;
}

interface ConnectionRow {
  project_name: string | null;
  project_gid: string;
  webhook_id: string | null;
  status: string;
  last_sync_at: string | null;
}

/**
 * Settings (/settings) — account, team roles (admin-managed; RLS and
 * the self-change guard are enforced server-side), the live Asana
 * connection and the consent-first metric provenance summary.
 */
@Component({
  selector: 'app-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslatePipe],
  templateUrl: './settings.html',
  host: { class: 'block' },
})
export class Settings {
  protected readonly auth = inject(AuthService);
  private readonly asana = inject(AsanaApiService);
  protected readonly campaignContext = inject(CampaignContextService);

  protected readonly team = signal<TeamRow[]>([]);
  protected readonly connections = signal<ConnectionRow[]>([]);
  protected readonly connection = computed(() => this.connections()[0] ?? null);
  protected readonly sourceCounts = signal<Record<string, number>>({});
  protected readonly savingId = signal<string | null>(null);
  protected readonly note = signal<string | null>(null);

  /* ── Admin-only Asana Board Integration Wizard ──────────────── */
  protected readonly patInput = signal('');
  protected readonly asanaUser = signal<{ name: string; email?: string } | null>(null);
  protected readonly workspaces = signal<{ gid: string; name: string }[]>([]);
  protected readonly selectedWorkspaceGid = signal('');
  protected readonly asanaProjects = signal<{ gid: string; name: string }[]>([]);
  protected readonly selectedProjectGid = signal('');
  protected readonly boardInspection = signal<{
    project: { gid: string; name: string };
    stages: { stage: string; canonicalName: string; matchedSection: string | null }[];
    customFields: string[];
  } | null>(null);
  protected readonly campaignLinkMode = signal<'new' | 'existing'>('new');
  protected readonly selectedCampaignId = signal('');
  protected readonly newCampaignName = signal('');
  protected readonly createMissingSections = signal(true);
  protected readonly wizardBusy = signal(false);
  protected readonly wizardError = signal<string | null>(null);
  protected readonly wizardSuccess = signal<string | null>(null);

  protected readonly isAdmin = computed(() => this.auth.profile()?.role === 'admin');
  protected readonly selfId = computed(() => this.auth.profile()?.id ?? null);

  /** Template helpers (module functions are not template-accessible). */
  protected readonly timeAgo = timeAgo;

  /** Row count for a metric source (avoids NG8102 in the template). */
  protected sourceCount(source: 'api' | 'declared' | 'manual'): number {
    return this.sourceCounts()[source] ?? 0;
  }

  constructor() {
    void this.loadAll();
  }

  private async loadAll(): Promise<void> {
    const [team, conns, sources] = await Promise.all([
      supabase.from('profiles').select('*').order('created_at'),
      supabase
        .from('asana_connections')
        .select('project_name, project_gid, webhook_id, status, last_sync_at')
        .order('created_at', { ascending: false }),
      supabase.from('influencer_platform_metrics').select('source'),
    ]);
    if (team.data) this.team.set(team.data as unknown as TeamRow[]);
    if (conns.data) this.connections.set(conns.data as unknown as ConnectionRow[]);
    if (sources.data) {
      const counts: Record<string, number> = {};
      for (const row of sources.data as { source: string }[]) {
        counts[row.source] = (counts[row.source] ?? 0) + 1;
      }
      this.sourceCounts.set(counts);
    }
  }

  /* ── Admin-only Asana Board Setup actions ────────────────────── */

  protected async validateAsanaPat(): Promise<void> {
    if (!this.isAdmin() || this.wizardBusy()) return;
    this.wizardBusy.set(true);
    this.wizardError.set(null);
    this.wizardSuccess.set(null);
    try {
      const pat = this.patInput().trim() || undefined;
      const res = await this.asana.validatePat(pat);
      this.asanaUser.set(res.user);
      this.workspaces.set(res.workspaces);
      if (res.workspaces[0]) {
        await this.selectWorkspace(res.workspaces[0].gid);
      }
    } catch (err) {
      this.wizardError.set(err instanceof Error ? err.message : 'Asana validation failed.');
    } finally {
      this.wizardBusy.set(false);
    }
  }

  protected async selectWorkspace(workspaceGid: string): Promise<void> {
    this.selectedWorkspaceGid.set(workspaceGid);
    this.selectedProjectGid.set('');
    this.boardInspection.set(null);
    if (!workspaceGid) {
      this.asanaProjects.set([]);
      return;
    }
    this.wizardBusy.set(true);
    this.wizardError.set(null);
    try {
      const pat = this.patInput().trim() || undefined;
      const projects = await this.asana.listProjects(workspaceGid, pat);
      this.asanaProjects.set(projects);
    } catch (err) {
      this.wizardError.set(err instanceof Error ? err.message : 'Failed to list Asana projects.');
    } finally {
      this.wizardBusy.set(false);
    }
  }

  protected async selectProject(projectGid: string): Promise<void> {
    this.selectedProjectGid.set(projectGid);
    this.boardInspection.set(null);
    if (!projectGid) return;
    this.wizardBusy.set(true);
    this.wizardError.set(null);
    try {
      const pat = this.patInput().trim() || undefined;
      const info = await this.asana.inspectBoard(projectGid, pat);
      this.boardInspection.set(info);
      if (!this.newCampaignName()) {
        this.newCampaignName.set(info.project.name);
      }
    } catch (err) {
      this.wizardError.set(err instanceof Error ? err.message : 'Failed to inspect Asana board.');
    } finally {
      this.wizardBusy.set(false);
    }
  }

  protected async provisionSelectedBoard(): Promise<void> {
    if (!this.isAdmin() || !this.selectedProjectGid() || this.wizardBusy()) return;
    this.wizardBusy.set(true);
    this.wizardError.set(null);
    this.wizardSuccess.set(null);
    try {
      const pat = this.patInput().trim() || undefined;
      const res = await this.asana.provisionBoard({
        projectId: this.selectedProjectGid(),
        workspaceId: this.selectedWorkspaceGid() || undefined,
        campaignId: this.campaignLinkMode() === 'existing' ? this.selectedCampaignId() || undefined : undefined,
        campaignName: this.campaignLinkMode() === 'new' ? this.newCampaignName().trim() || undefined : undefined,
        createMissingSections: this.createMissingSections(),
        pat,
      });
      await this.asana.createWebhook(res.projectGid).catch(() => null);
      this.wizardSuccess.set(
        `Board "${res.projectName}" connected (${res.createdSections} section(s) created, ${res.syncedTasks} task(s) synced).`,
      );
      await Promise.all([this.loadAll(), this.campaignContext.reload()]);
    } catch (err) {
      this.wizardError.set(err instanceof Error ? err.message : 'Failed to connect Asana board.');
    } finally {
      this.wizardBusy.set(false);
    }
  }

  protected async disconnectBoard(projectGid: string): Promise<void> {
    if (!this.isAdmin() || this.wizardBusy()) return;
    this.wizardBusy.set(true);
    this.wizardError.set(null);
    try {
      await this.asana.disconnectBoard(projectGid);
      await Promise.all([this.loadAll(), this.campaignContext.reload()]);
    } catch (err) {
      this.wizardError.set(err instanceof Error ? err.message : 'Failed to disconnect board.');
    } finally {
      this.wizardBusy.set(false);
    }
  }

  /** Admin-only role change (server blocks self-changes via trigger). */
  protected async changeRole(row: TeamRow, value: string): Promise<void> {
    const role = value as TeamRow['role'];
    if (role === row.role || this.savingId() !== null) return;
    if (!this.isAdmin()) {
      this.note.set('Only admins can change team roles.');
      return;
    }
    if (row.id === this.selfId()) {
      this.note.set('You cannot change your own role.');
      return;
    }
    this.savingId.set(row.id);
    const { error } = await supabase.from('profiles').update({ role }).eq('id', row.id);
    this.savingId.set(null);
    if (error) {
      this.note.set(error.message);
      return;
    }
    this.note.set(`${row.full_name ?? row.email} is now ${role}.`);
    await this.loadAll();
    setTimeout(() => this.note.set(null), 4000);
  }

  protected initials(name: string | null, email: string): string {
    return (name ?? email)
      .split(/[\s@.]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]!.toUpperCase())
      .join('');
  }
}
