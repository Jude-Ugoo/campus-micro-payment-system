use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount};

declare_id!("8u8YumQ8haNSefCS6hdHNSffkA1r2Tnx7ybLXTTDT6SR");

#[program]
pub mod campus_payment {
    use super::*;

    pub fn initialize(ctx: Context<Initialize>, fee_rate: u64) -> Result<()> {
        let global_state = &mut ctx.accounts.global_state;

        global_state.admin = ctx.accounts.admin.key();
        global_state.fee_rate = fee_rate;
        global_state.total_payments = 0;
        global_state.total_volume = 0;

        Ok(())
    }

    pub fn initialize_escrow(ctx: Context<InitializeEscrow>) -> Result<()> {
        let escrow = &mut ctx.accounts.escrow;

        escrow.bump = ctx.bumps.escrow;
        escrow.authority = ctx.accounts.authority.key();
        escrow.token_account = ctx.accounts.escrow_token_account.key();

        Ok(())
    }

    // Initialize a student's payment account
    pub fn initialize_student(ctx: Context<InitializeStudent>) -> Result<()> {
        let student_account = &mut ctx.accounts.student_account;

        student_account.student = ctx.accounts.student.key();
        student_account.total_spent = 0;
        student_account.payment_count = 0;

        Ok(())
    }

    // Register a vendor
    pub fn register_vendor(ctx: Context<RegisterVendor>, name: String) -> Result<()> {
        let vendor_account = &mut ctx.accounts.vendor_account;

        vendor_account.vendor = ctx.accounts.vendor.key();
        vendor_account.name = name;
        vendor_account.total_earned = 0;
        vendor_account.is_active = true;

        Ok(())
    }

    // Make a payment with fees and validation
    pub fn make_payment(ctx: Context<MakePayment>, amount: u64) -> Result<()> {
        let global_state = &ctx.accounts.global_state;
        let student_account = &mut ctx.accounts.student_account;
        let vendor_account = &mut ctx.accounts.vendor_account;

        // Validation
        require!(vendor_account.is_active, ErrorCode::VendorInactive);
        require!(amount > 0, ErrorCode::InvalidAmount);
        require!(
            ctx.accounts.student_token_account.amount >= amount,
            ErrorCode::InsufficientFunds
        );

        // Calculate fee
        let fee = amount
            .checked_mul(global_state.fee_rate)
            .unwrap()
            .checked_div(10000)
            .unwrap();
        let net_amount = amount.checked_sub(fee).unwrap();

        // 1. Transfer Full amount from Student to Escrow
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                token::Transfer {
                    from: ctx.accounts.student_token_account.to_account_info(),
                    to: ctx.accounts.escrow_token_account.to_account_info(),
                    authority: ctx.accounts.student.to_account_info(),
                },
            ),
            amount,
        )?;

        // 2. Transfer net amount from escrow to vendor (PDA-controlled)
        let escrow_seeds: &[&[u8]] = &[b"escrow", &[ctx.accounts.escrow.bump]];
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                token::Transfer {
                    from: ctx.accounts.escrow_token_account.to_account_info(),
                    to: ctx.accounts.vendor_token_account.to_account_info(),
                    authority: ctx.accounts.escrow.to_account_info(),
                },
                &[escrow_seeds],
            ),
            net_amount,
        )?;

        // 3. Transfer fee from escrow to campus treasury (PDA-controlled)
        if fee > 0 {
            token::transfer(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.to_account_info(),
                    token::Transfer {
                        from: ctx.accounts.escrow_token_account.to_account_info(),
                        to: ctx.accounts.campus_treasury.to_account_info(),
                        authority: ctx.accounts.escrow.to_account_info(),
                    },
                    &[escrow_seeds],
                ),
                fee,
            )?;
        }

        // Update state
        student_account.total_spent += amount;
        student_account.payment_count += 1;
        vendor_account.total_earned += net_amount;

        // Log transaction for AI analytics
        emit!(PaymentEvent {
            student: *ctx.accounts.student.key,
            vendor: *ctx.accounts.vendor.key,
            amount,
            fee,
            timestamp: Clock::get()?.unix_timestamp,
        });

        Ok(())
    }
}

// Global program state (PDA)
#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(
        init,
        payer = admin,
        space = 8 + 32 + 8 + 8 + 8,
        seeds = [b"global"],
        bump
    )]
    pub global_state: Account<'info, GlobalState>,

    #[account(mut)]
    pub admin: Signer<'info>,

    pub system_program: Program<'info, System>,
}

// Student-specific account (PDA)
#[derive(Accounts)]
pub struct InitializeStudent<'info> {
    #[account(
        init, payer = student,
        space = 8 + 32 + 8 + 8,
        seeds = [b"student", student.key().as_ref()],
        bump
    )]
    pub student_account: Account<'info, StudentAccount>,

    #[account(mut)]
    pub student: Signer<'info>,

    pub system_program: Program<'info, System>,
}

// Vendor registration (PDA)
#[derive(Accounts)]
pub struct RegisterVendor<'info> {
    #[account(
        init,
        payer = vendor,
        space = 8 + 32 + 32 + 8 + 1, // name up to 32 chars
        seeds = [b"vendor", vendor.key().as_ref()],
        bump
    )]
    pub vendor_account: Account<'info, VendorAccount>,

    #[account(mut)]
    pub vendor: Signer<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct InitializeEscrow<'info> {
    #[account(
        init,
        payer = authority,
        space = 8 + 1 + 32 + 32,
        seeds = [b"escrow"],
        bump
    )]
    pub escrow: Account<'info, EscrowAccount>,

    #[account(mut)]
    pub authority: Signer<'info>,

    pub escrow_token_account: Account<'info, TokenAccount>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct MakePayment<'info> {
    #[account(
        seeds = [b"escrow"],
        bump,
    )]
    pub escrow: Account<'info, EscrowAccount>,

    #[account(
        seeds = [b"global"],
        bump
    )]
    pub global_state: Account<'info, GlobalState>,

    #[account(
        mut,
        seeds = [b"student", student.key().as_ref()],
        bump,
        has_one = student
    )]
    pub student_account: Account<'info, StudentAccount>,

    #[account(
        mut,
        seeds = [b"vendor", vendor.key().as_ref()],
        bump,
        has_one = vendor
    )]
    pub vendor_account: Account<'info, VendorAccount>,

    #[account(mut)]
    pub student: Signer<'info>,

    /// CHECK: Verified by vendor_account constraint
    pub vendor: AccountInfo<'info>,

    #[account(
        mut,
        constraint = escrow_token_account.owner == escrow.key()
    )]
    pub escrow_token_account: Account<'info, TokenAccount>,
    #[account(mut)]
    pub student_token_account: Account<'info, TokenAccount>,
    #[account(mut)]
    pub vendor_token_account: Account<'info, TokenAccount>,

    // Campus treasury PDA token account
    #[account(
        mut,
        
    )]
    pub campus_treasury: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
}

#[account]
pub struct PaymentAccount {
    pub student: Pubkey,
    // pub balance: u64,
}

#[account]
pub struct GlobalState {
    pub admin: Pubkey,
    pub fee_rate: u64, // Basis points (100 = 1%)
    pub total_payments: u64,
    pub total_volume: u64,
}

#[account]
pub struct StudentAccount {
    pub student: Pubkey,
    pub total_spent: u64,
    pub payment_count: u64,
}

#[account]
pub struct VendorAccount {
    pub vendor: Pubkey,
    pub name: String,
    pub total_earned: u64,
    pub is_active: bool,
}

#[account]
pub struct EscrowAccount {
    pub bump: u8,
    pub authority: Pubkey,
    pub token_account: Pubkey,
}

#[event]
pub struct PaymentEvent {
    pub student: Pubkey,
    pub vendor: Pubkey,
    pub amount: u64,
    pub fee: u64,
    pub timestamp: i64,
}

#[error_code]
pub enum ErrorCode {
    #[msg("Insufficient funds for payment.")]
    InsufficientFunds,
    #[msg("Vendor is not active.")]
    VendorInactive,
    #[msg("Invalid payment amount.")]
    InvalidAmount,
}
