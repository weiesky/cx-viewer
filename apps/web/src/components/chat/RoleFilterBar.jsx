import React from 'react';
import { getSvgAvatar } from '../../utils/helpers';
import { UserAvatar } from '../common/PortraitAvatar';
import styles from './RoleFilterBar.module.css';

function RoleFilterBar({ roles, selectedRoles, onToggle, style }) {
  if (!roles || roles.length === 0) return null;

  return (
    <div className={styles.roleFilterBar} data-workspace-panel="filter" style={style}>
      {roles.map(r => {
        const selected = selectedRoles.has(r.key);
        return (
          <button key={r.key}
            className={selected ? styles.roleChipActive : styles.roleChip}
            aria-pressed={selected}
            onClick={() => onToggle(r.key)}
          >
            {r.key === 'user' ? (
              <UserAvatar src={r.avatarImg} className={styles.roleAvatarImg} alt="" animated={false} />
            ) : (
              <div className={styles.roleAvatar}
                style={{ background: r.color }}
                data-model-monochrome={r.avatarMonochrome ? 'true' : undefined}
                dangerouslySetInnerHTML={{ __html: r.avatarSvg || getSvgAvatar(r.avatarType) }}
              />
            )}
            <span className={styles.roleName}>{r.name}</span>
            {selected && <span className={styles.roleCheck} aria-hidden="true">✓</span>}
          </button>
        );
      })}
    </div>
  );
}

export default RoleFilterBar;
