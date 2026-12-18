import { Entity, PrimaryGeneratedColumn, Column, OneToMany, CreateDateColumn, type Relation } from "typeorm";
import { RefreshToken } from "@/entities/refresh-token.entity";
import { UserRole } from "@/entities/user-role.entity";

@Entity()
export class User {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  username: string;

  @Column({
    default: false,
  })
  isDemoUser: boolean;

  @Column({
    default: false,
  })
  isRootUser: boolean;

  @Column({
    default: false,
  })
  isVerified: boolean;

  @Column({
    default: true,
  })
  needsPasswordChange: boolean;

  @Column()
  passwordHash: string;

  // Preferred UI language (e.g. "es", "pt-BR"); null = follow the browser
  @Column({ type: "varchar", nullable: true, default: null })
  language: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @OneToMany(() => UserRole, (ur) => ur.user, { eager: true })
  roles?: Relation<UserRole>[];

  @OneToMany(() => RefreshToken, (refreshToken) => refreshToken.user)
  refreshTokens: RefreshToken[];
}
