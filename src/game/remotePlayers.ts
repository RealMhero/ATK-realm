import * as THREE from 'three';
import { ArticulatedCharacter } from './character';
import type { SkillSlot } from './skills';
import type { ProceduralTexturePack } from './textures';
import type { NetworkPlayerState } from '../shared/multiplayer';

function shortestAngleDiff(from: number, to: number): number {
  let diff = (to - from + Math.PI) % (Math.PI * 2);
  if (diff < 0) diff += Math.PI * 2;
  return diff - Math.PI;
}

interface RemotePlayerEntry {
  id: string;
  char: ArticulatedCharacter;
  targetPos: THREE.Vector3;
  targetYaw: number;
  vx: number;
  vz: number;
  hp: number;
  maxHp: number;
  name: string;
  level: number;
  isDead: boolean;
  isSliding: boolean;
  gearSig: string;
  labelGroup: THREE.Group;
  hpFillMesh: THREE.Mesh;
  nameTex: THREE.CanvasTexture;
  nameSpriteMat: THREE.SpriteMaterial;
  lastUpdatedAt: number;
}

const _tmpVec = new THREE.Vector3();

function createRemoteNameplateTexture(name: string, level: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 68;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 320, 68);

  ctx.fillStyle = 'rgba(10, 15, 28, 0.86)';
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(10, 10, 300, 48, 12);
  ctx.fill();
  ctx.stroke();

  ctx.font = 'bold 23px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#e0f2fe';
  const display = `${name.slice(0, 16)} Lv.${level}`;
  ctx.fillText(display, 160, 34);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export class RemotePlayerManager {
  private scene: THREE.Scene;
  private textures: ProceduralTexturePack;
  private entries = new Map<string, RemotePlayerEntry>();

  private hpBgGeo: THREE.PlaneGeometry;
  private hpFillGeo: THREE.PlaneGeometry;
  private hpBgMat: THREE.MeshBasicMaterial;
  private hpFillMat: THREE.MeshBasicMaterial;

  constructor(scene: THREE.Scene, textures: ProceduralTexturePack) {
    this.scene = scene;
    this.textures = textures;
    this.hpBgGeo = new THREE.PlaneGeometry(1.06, 0.11);
    this.hpFillGeo = new THREE.PlaneGeometry(0.98, 0.068);
    this.hpBgMat = new THREE.MeshBasicMaterial({ color: 0x090d16, side: THREE.DoubleSide });
    this.hpFillMat = new THREE.MeshBasicMaterial({ color: 0x22c55e, side: THREE.DoubleSide });
  }

  private buildGearSig(p: NetworkPlayerState): string {
    const g = p.equippedGear;
    return `${p.armorEquipped ? 1 : 0}:${p.weaponMode}:${p.isTransformed ? 1 : 0}:${g.helm}_${g.armor}_${g.arms}_${g.boots}_${g.ring}_${g.neck}_${g.sword}_${g.bow}`;
  }

  public syncSnapshot(players: NetworkPlayerState[], selfId: string | null): void {
    const activeIds = new Set<string>();
    const now = performance.now();

    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      if (!p.id || (selfId && p.id === selfId)) continue;
      activeIds.add(p.id);

      let entry = this.entries.get(p.id);
      if (!entry) {
        const char = new ArticulatedCharacter(this.textures);
        char.group.position.set(p.x, p.y, p.z);
        char.group.rotation.y = p.yaw;
        char.applyEquippedGear(p.equippedGear, p.armorEquipped);
        char.setWeaponMode(p.weaponMode);
        char.syncTransformState(p.isTransformed);
        if (p.isDead) {
          char.triggerDeath();
        }
        this.scene.add(char.group);

        const labelGroup = new THREE.Group();
        labelGroup.position.set(0, 2.28, 0);
        char.group.add(labelGroup);

        const hpBg = new THREE.Mesh(this.hpBgGeo, this.hpBgMat);
        const hpFillMesh = new THREE.Mesh(this.hpFillGeo, this.hpFillMat);
        hpFillMesh.position.z = 0.004;
        labelGroup.add(hpBg, hpFillMesh);

        const nameTex = createRemoteNameplateTexture(p.name, p.level);
        const nameSpriteMat = new THREE.SpriteMaterial({
          map: nameTex,
          transparent: true,
          depthWrite: false,
        });
        const nameSprite = new THREE.Sprite(nameSpriteMat);
        nameSprite.position.set(0, 0.24, 0);
        nameSprite.scale.set(1.22, 0.26, 1);
        labelGroup.add(nameSprite);

        entry = {
          id: p.id,
          char,
          targetPos: new THREE.Vector3(p.x, p.y, p.z),
          targetYaw: p.yaw,
          vx: p.vx,
          vz: p.vz,
          hp: p.hp,
          maxHp: Math.max(1, p.maxHp),
          name: p.name,
          level: p.level,
          isDead: p.isDead,
          isSliding: p.isSliding,
          gearSig: this.buildGearSig(p),
          labelGroup,
          hpFillMesh,
          nameTex,
          nameSpriteMat,
          lastUpdatedAt: now,
        };
        this.entries.set(p.id, entry);
      } else {
        entry.targetPos.set(p.x, p.y, p.z);
        entry.targetYaw = p.yaw;
        entry.vx = p.vx;
        entry.vz = p.vz;
        entry.hp = p.hp;
        entry.maxHp = Math.max(1, p.maxHp);
        entry.lastUpdatedAt = now;

        const nextSig = this.buildGearSig(p);
        if (nextSig !== entry.gearSig) {
          entry.gearSig = nextSig;
          entry.char.applyEquippedGear(p.equippedGear, p.armorEquipped);
          if (entry.char.weaponMode !== p.weaponMode) {
            entry.char.setWeaponMode(p.weaponMode);
          }
          if (entry.char.transformed !== p.isTransformed) {
            entry.char.syncTransformState(p.isTransformed);
          }
        }

        if (p.name !== entry.name || p.level !== entry.level) {
          entry.name = p.name;
          entry.level = p.level;
          const nextTex = createRemoteNameplateTexture(p.name, p.level);
          entry.nameSpriteMat.map = nextTex;
          entry.nameSpriteMat.needsUpdate = true;
          entry.nameTex.dispose();
          entry.nameTex = nextTex;
        }

        if (p.isDead && !entry.isDead) {
          entry.isDead = true;
          entry.char.triggerDeath();
        } else if (!p.isDead && entry.isDead) {
          entry.isDead = false;
          entry.char.revive();
        }

        if (p.isSliding && !entry.isSliding) {
          entry.char.triggerSlide();
        }
        entry.isSliding = p.isSliding;
      }
    }

    for (const id of this.entries.keys()) {
      if (!activeIds.has(id)) {
        this.removePlayer(id);
      }
    }
  }

  public removePlayer(playerId: string): void {
    const entry = this.entries.get(playerId);
    if (!entry) return;
    this.scene.remove(entry.char.group);
    entry.char.dispose();
    entry.nameTex.dispose();
    entry.nameSpriteMat.dispose();
    this.entries.delete(playerId);
  }

  public playAction(playerId: string, action: string, skillSlot?: number): void {
    const entry = this.entries.get(playerId);
    if (!entry) return;
    if (action === 'attack') {
      entry.char.triggerAttack();
    } else if (action === 'slide') {
      entry.char.triggerSlide();
    } else if (action === 'plunge') {
      entry.char.triggerPlungeSlash();
    } else if (action === 'air_volley') {
      entry.char.triggerBowAirVolley();
    } else if (action === 'transform') {
      entry.char.triggerTransform();
    } else if (action === 'skill' && typeof skillSlot === 'number' && skillSlot >= 1 && skillSlot <= 4) {
      entry.char.forceTriggerSkill(skillSlot as SkillSlot);
    }
  }

  public update(
    dt: number,
    cameraPos: THREE.Vector3,
    getSurfaceHeight: (x: number, z: number, curY?: number) => number,
  ): void {
    for (const entry of this.entries.values()) {
      const pos = entry.char.group.position;
      const dx = entry.targetPos.x - pos.x;
      const dz = entry.targetPos.z - pos.z;

      if (dx * dx + dz * dz > 100) {
        pos.copy(entry.targetPos);
        entry.char.group.rotation.y = entry.targetYaw;
      } else {
        pos.x = THREE.MathUtils.damp(pos.x, entry.targetPos.x, 14, dt);
        pos.z = THREE.MathUtils.damp(pos.z, entry.targetPos.z, 14, dt);
        pos.y = THREE.MathUtils.damp(pos.y, entry.targetPos.y, 16, dt);
        entry.char.group.rotation.y +=
          shortestAngleDiff(entry.char.group.rotation.y, entry.targetYaw) * Math.min(1, dt * 14);
      }

      const gy = getSurfaceHeight(pos.x, pos.z, pos.y);
      const airborne = pos.y > gy + 0.28;
      entry.char.setAirborneState(!airborne, 0, false);

      const speed = Math.hypot(entry.vx, entry.vz);
      const moveIntensity = THREE.MathUtils.clamp(speed / 7.4, 0, 1);
      const isRunning = speed > 4.2;

      entry.char.update(dt, entry.isDead ? 0 : moveIntensity, isRunning);

      const ratio = THREE.MathUtils.clamp(entry.hp / Math.max(1, entry.maxHp), 0, 1);
      entry.hpFillMesh.scale.x = Math.max(0.001, ratio);
      entry.hpFillMesh.position.x = -(1 - ratio) * 0.49;

      _tmpVec.copy(cameraPos);
      entry.labelGroup.position.y = entry.char.transformed ? 2.65 : 2.28;
      entry.labelGroup.lookAt(_tmpVec);
    }
  }

  public clear(): void {
    for (const id of Array.from(this.entries.keys())) {
      this.removePlayer(id);
    }
  }

  public dispose(): void {
    this.clear();
    this.hpBgGeo.dispose();
    this.hpFillGeo.dispose();
    this.hpBgMat.dispose();
    this.hpFillMat.dispose();
  }
}
